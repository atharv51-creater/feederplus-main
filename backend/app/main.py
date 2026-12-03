from __future__ import annotations

import copy
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import logging
import os
from pathlib import Path
from typing import Any, Dict, Optional
import uuid

from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.agents.chatbot import answer_dispatcher_query
from app.agents.comms import generate_driver_alerts, synthesize_driver_tts
from app.agents.forecast import build_surge_forecast
from app.agents.perception import analyze_platform_frame
from app.config import get_app_settings, get_gemini_settings
from app.data.pune_metro import STATIONS
from app.models import (
    AnalyzeFrameResponse,
    ChatRequest,
    ChatResponse,
    DispatchActionRequest,
    DispatchRecommendation,
    DriverAcceptRequest,
    DriverCompleteRequest,
    ForecastWindow,
    RiderDestinationRequest,
    RiderJoinPoolRequest,
    TtsRequest,
)
from app.services.fallback import get_cached_analysis_fallback, get_initial_recommendations
from app.services.kafka_service import kafka_service
from app.services.mongodb_store import mongo_store
from app.services.redis_cache import redis_cache

logger = logging.getLogger("uvicorn.error")

settings = get_app_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Seed MongoDB with stations on startup, start Kafka consumer; clean up on shutdown."""
    try:
        existing = mongo_store.get_all_stations()
        if not existing:
            for sid, station in STATIONS.items():
                mongo_store.upsert_station(sid, copy.deepcopy(station))
            logger.info("[FeederPulse] Seeded %d stations into MongoDB", len(STATIONS))
        else:
            logger.info("[FeederPulse] Loaded %d existing stations from MongoDB", len(existing))
    except Exception as exc:
        logger.warning("[FeederPulse] Station seeding skipped: %s", exc)

    try:
        kafka_service.start_consumer()
    except Exception as exc:
        logger.warning("[FeederPulse] Kafka consumer start skipped: %s", exc)

    yield

    try:
        kafka_service.stop()
    except Exception:
        pass


app = FastAPI(
    title="FeederPulse API",
    description="Train-synced last-mile dispatch backend for Pune Metro",
    version="1.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class _TransitState:
    def __init__(self) -> None:
        self.stations: Dict[str, Dict[str, Any]] = copy.deepcopy(STATIONS)
        self.recommendations: Dict[str, DispatchRecommendation] = get_initial_recommendations()
        self.active_driver_station_id: str = "balewadi"
        self.active_driver_dispatch: Optional[Dict[str, Any]] = None
        self.last_sync_at: str = datetime.now(timezone.utc).isoformat()

    def touch(self) -> None:
        self.last_sync_at = datetime.now(timezone.utc).isoformat()

    def add_recommendation(self, rec: DispatchRecommendation) -> None:
        stale_ids = [
            rid
            for rid, existing in self.recommendations.items()
            if existing.station_id == rec.station_id and existing.status == "pending"
        ]
        for rid in stale_ids:
            self.recommendations.pop(rid, None)
        self.recommendations[rec.id] = rec

    def snapshot(self) -> Dict[str, Any]:
        recs = sorted(
            self.recommendations.values(),
            key=lambda r: r.created_at,
            reverse=True,
        )
        return {
            "stations": list(self.stations.values()),
            "recommendations": [r.model_dump() for r in recs],
            "active_driver_station_id": self.active_driver_station_id,
            "active_driver_dispatch": self.active_driver_dispatch,
            "last_sync_at": self.last_sync_at,
        }


state = _TransitState()


def _persist_station(station_id: str, station: Dict[str, Any]) -> None:
    """Write station to MongoDB and Redis cache; publish surge event."""
    try:
        mongo_store.upsert_station(station_id, station)
    except Exception as exc:
        logger.warning("[FeederPulse] mongo upsert_station failed: %s", exc)
    try:
        redis_cache.set_station(station_id, station)
        redis_cache.set_stations_all(state.snapshot())
    except Exception as exc:
        logger.warning("[FeederPulse] redis cache station failed: %s", exc)
    try:
        kafka_service.publish_surge(
            station_id,
            {
                "station_id": station_id,
                "surge_level": station.get("surge_level"),
                "baseline_exits": station.get("baseline_exits"),
                "ts": state.last_sync_at,
            },
        )
    except Exception as exc:
        logger.warning("[FeederPulse] kafka publish_surge failed: %s", exc)


def _persist_recommendation(rec: DispatchRecommendation) -> None:
    """Write recommendation to MongoDB and Redis cache; publish Kafka event."""
    try:
        mongo_store.insert_recommendation(rec.model_dump())
    except Exception as exc:
        logger.warning("[FeederPulse] mongo insert_recommendation failed: %s", exc)
    try:
        redis_cache.set_recommendation(rec.id, rec.model_dump())
    except Exception as exc:
        logger.warning("[FeederPulse] redis cache recommendation failed: %s", exc)
    try:
        kafka_service.publish_dispatch_recommendation(
            rec.id,
            {
                "id": rec.id,
                "station_id": rec.station_id,
                "station_name": rec.station_name,
                "severity": rec.severity,
                "action_type": rec.action_type,
                "status": rec.status,
                "estimated_exits": rec.estimated_exits,
                "ts": rec.created_at,
            },
        )
    except Exception as exc:
        logger.warning("[FeederPulse] kafka publish_dispatch_recommendation failed: %s", exc)


def _persist_dispatch_action(rec_id: str, decision: str, station_id: str) -> None:
    """Update recommendation status in MongoDB; publish Kafka action event."""
    try:
        mongo_store.update_recommendation_status(rec_id, decision)
    except Exception as exc:
        logger.warning("[FeederPulse] mongo update_recommendation_status failed: %s", exc)
    try:
        kafka_service.publish_dispatch_action(
            rec_id,
            {
                "recommendation_id": rec_id,
                "station_id": station_id,
                "decision": decision,
                "ts": state.last_sync_at,
            },
        )
    except Exception as exc:
        logger.warning("[FeederPulse] kafka publish_dispatch_action failed: %s", exc)


def _persist_driver_accept(station_id: str, dispatch: Dict[str, Any]) -> None:
    """Persist driver accept to MongoDB driver_status; cache active dispatch in Redis; publish Kafka."""
    try:
        mongo_store.upsert_driver_status(station_id, dispatch)
    except Exception as exc:
        logger.warning("[FeederPulse] mongo upsert_driver_status failed: %s", exc)
    try:
        redis_cache.set_active_dispatch(dispatch)
    except Exception as exc:
        logger.warning("[FeederPulse] redis cache active_dispatch failed: %s", exc)
    try:
        kafka_service.publish_driver_accept(station_id, dispatch)
    except Exception as exc:
        logger.warning("[FeederPulse] kafka publish_driver_accept failed: %s", exc)


def _persist_rider_signal(station_id: str, destination: str, signal_type: str) -> None:
    """Persist rider destination signal to MongoDB; publish Kafka event."""
    try:
        mongo_store.insert_rider_signal(
            {
                "station_id": station_id,
                "destination": destination,
                "signal_type": signal_type,
            }
        )
    except Exception as exc:
        logger.warning("[FeederPulse] mongo insert_rider_signal failed: %s", exc)
    try:
        if signal_type == "destination":
            kafka_service.publish_rider_destination(
                station_id,
                {"station_id": station_id, "destination": destination, "ts": state.last_sync_at},
            )
        else:
            kafka_service.publish_rider_join_pool(
                station_id,
                {"station_id": station_id, "destination": destination, "ts": state.last_sync_at},
            )
    except Exception as exc:
        logger.warning("[FeederPulse] kafka publish_rider_signal failed: %s", exc)


@app.get("/api/health")
def health() -> Dict[str, Any]:
    gemini_settings = get_gemini_settings()
    return {
        "status": "ok",
        "service": "feederpulse-api",
        "gemini_configured": bool(gemini_settings.api_key),
        "kafka": kafka_service.available,
        "redis": redis_cache.available,
        "mongodb": mongo_store.available,
        "models": {
            "vision": gemini_settings.vision_model,
            "reasoning": gemini_settings.reasoning_model,
            "tts": gemini_settings.tts_model,
        },
    }


@app.get("/api/state")
def get_state() -> Dict[str, Any]:
    # Fast path: Redis cache for subscriber screens
    try:
        cached = redis_cache.get_stations_all()
        if isinstance(cached, dict) and "stations" in cached and "recommendations" in cached:
            return cached
    except Exception as exc:
        logger.warning("[FeederPulse] redis get_stations_all failed: %s", exc)

    snap = state.snapshot()
    try:
        redis_cache.set_stations_all(snap)
    except Exception:
        pass
    return snap


@app.post("/api/analyze-frame", response_model=AnalyzeFrameResponse)
async def analyze_frame(
    station_id: str = Form("hinjawadi-phase-2"),
    simulate: bool = Form(False),
    scenario: str = Form("office_rush"),
    image: Optional[UploadFile] = File(None),
) -> AnalyzeFrameResponse:
    if station_id not in state.stations:
        raise HTTPException(status_code=404, detail=f"Unknown station_id: {station_id}")

    station = state.stations[station_id]
    gemini_settings = get_gemini_settings()

    def _build_fallback_response(reason_label: str, rec_source: str = "simulated") -> AnalyzeFrameResponse:
        logger.info("[FeederPulse] /api/analyze-frame -> FALLBACK (station=%s, reason=%s)", station_id, reason_label)
        fallback = get_cached_analysis_fallback(station_id, scenario=scenario)
        rec_fb = fallback.recommendation
        rec_fb.id = f"rec-{station_id}-{uuid.uuid4().hex[:6]}"
        rec_fb.source = rec_source  # type: ignore[assignment]
        state.add_recommendation(rec_fb)
        station["surge_level"] = fallback.forecast.surge_level
        station["baseline_exits"] = fallback.forecast.predicted_exiting_passengers
        state.active_driver_station_id = station_id
        state.touch()
        _persist_station(station_id, station)
        _persist_recommendation(rec_fb)
        return AnalyzeFrameResponse(
            station_id=station_id,
            perception=fallback.perception,
            forecast=fallback.forecast,
            recommendation=rec_fb,
            is_fallback=True,
            used_fallback=True,
            model_used="cached-fallback",
        )

    image_bytes = await image.read() if image is not None else b""
    mime_type = (image.content_type if image is not None else None) or "image/jpeg"

    if simulate or image is None:
        if not gemini_settings.api_key:
            reason = "simulate=true_no_api_key" if simulate else "no_image_uploaded"
            return _build_fallback_response(reason, rec_source="simulated" if simulate else "live_schedule")
        # Use simulated platform camera perception + run live Gemini reasoning & multilingual alerts
        perception = get_cached_analysis_fallback(station_id, scenario=scenario).perception
        rec_source = "simulated"
        vision_or_reasoning_model = gemini_settings.reasoning_model
    else:
        perception = (
            analyze_platform_frame(
                image_bytes=image_bytes,
                mime_type=mime_type,
                station_name=station["name"],
                line_name=station["line_name"],
            )
            if image_bytes
            else None
        )
        if perception is None:
            reason = (
                "empty_image"
                if not image_bytes
                else "missing_api_key"
                if not gemini_settings.api_key
                else "gemini_vision_error"
            )
            return _build_fallback_response(reason)
        rec_source = "gemini_vision"
        vision_or_reasoning_model = gemini_settings.vision_model

    try:
        plan = build_surge_forecast(station, perception)
        forecast = ForecastWindow.model_validate(plan["forecast"])
        top_corridor = forecast.top_corridors[0] if forecast.top_corridors else station["auto_pool"]["corridor"]

        alerts = generate_driver_alerts(
            station_short_name=station["short_name"],
            eta_min=forecast.next_train_eta_min,
            top_corridor=top_corridor,
            severity=forecast.surge_level,
        )

        rec = DispatchRecommendation(
            id=f"rec-{station_id}-{uuid.uuid4().hex[:6]}",
            station_id=station_id,
            station_name=station["name"],
            line_id=station["line_id"],
            severity=forecast.surge_level,
            title=plan["title"],
            rationale=plan["rationale"],
            action_type=plan["action_type"],  # type: ignore[arg-type]
            bus_route=station["feeder_bus"]["route"],
            hold_minutes=plan.get("hold_minutes"),
            extra_autos=plan.get("extra_autos", 2),
            synced_badge_text=plan["synced_badge_text"],
            estimated_exits=forecast.predicted_exiting_passengers,
            next_train_eta_min=forecast.next_train_eta_min,
            context_tags=perception.context_tags,
            status="pending",
            source=rec_source,  # type: ignore[arg-type]
            driver_alerts=alerts,
            created_at=datetime.now(timezone.utc).isoformat(),
        )
    except Exception as exc:
        logger.warning("[FeederPulse] Live Gemini forecast/comms failed: %s", exc)
        return _build_fallback_response("gemini_pipeline_error")

    used_live = bool(plan.get("used_live_gemini", True))
    active_model = str(plan.get("model_used") or vision_or_reasoning_model)

    state.add_recommendation(rec)
    station["surge_level"] = forecast.surge_level
    station["baseline_exits"] = forecast.predicted_exiting_passengers
    state.active_driver_station_id = station_id
    state.touch()

    # Persist + cache + stream
    _persist_station(station_id, station)
    _persist_recommendation(rec)
    try:
        kafka_service.publish_camera_frame(
            station_id,
            {
                "station_id": station_id,
                "station_name": station["name"],
                "perception": perception.model_dump(),
                "forecast": forecast.model_dump(),
                "ts": rec.created_at,
            },
        )
        kafka_service.publish_perception(
            station_id,
            {
                "station_id": station_id,
                "estimated_exit_count": perception.estimated_exit_count,
                "density_level": perception.density_level,
                "context_tags": perception.context_tags,
                "ts": rec.created_at,
            },
        )
    except Exception as exc:
        logger.warning("[FeederPulse] kafka publish camera/perception failed: %s", exc)

    logger.info(
        "[FeederPulse] /api/analyze-frame -> LIVE GEMINI (station=%s, vision=%s, reasoning=%s, exits=%s)",
        station_id,
        gemini_settings.vision_model,
        gemini_settings.reasoning_model,
        forecast.predicted_exiting_passengers,
    )

    return AnalyzeFrameResponse(
        station_id=station_id,
        perception=perception,
        forecast=forecast,
        recommendation=rec,
        is_fallback=not used_live,
        used_fallback=not used_live,
        model_used=active_model if used_live else "cached-fallback",
    )


@app.post("/api/tts")
def text_to_speech(payload: TtsRequest) -> Response:
    audio_result = synthesize_driver_tts(text=payload.text, lang=payload.lang)
    if audio_result is None:
        raise HTTPException(
            status_code=503,
            detail="Gemini TTS unavailable; fall back to browser speechSynthesis",
        )
    audio_bytes, mime_type = audio_result
    return Response(content=audio_bytes, media_type=mime_type)


@app.post("/api/chat", response_model=ChatResponse)
def dispatcher_chat(payload: ChatRequest) -> ChatResponse:
    return answer_dispatcher_query(
        message=payload.message,
        snapshot=state.snapshot(),
        station_id=payload.station_id,
        line_filter=payload.line_filter,
        history=payload.history,
    )


@app.post("/api/reset")
def reset_demo_state() -> Dict[str, Any]:
    state.stations = copy.deepcopy(STATIONS)
    state.recommendations = get_initial_recommendations()
    state.active_driver_station_id = "balewadi"
    state.active_driver_dispatch = None
    state.touch()
    snap = state.snapshot()
    try:
        redis_cache.delete_active_dispatch()
        redis_cache.set_stations_all(snap)
    except Exception as exc:
        logger.warning("[FeederPulse] redis reset sync failed: %s", exc)
    try:
        for sid, station in state.stations.items():
            mongo_store.upsert_station(sid, copy.deepcopy(station))
    except Exception as exc:
        logger.warning("[FeederPulse] mongo reset sync failed: %s", exc)
    logger.info("[FeederPulse] /api/reset -> Demo state restored to defaults")
    return {
        "status": "reset",
        "state": snap,
    }


@app.post("/api/dispatch/{station_id}/action")
def dispatch_action(station_id: str, payload: DispatchActionRequest) -> Dict[str, Any]:
    if station_id not in state.stations:
        raise HTTPException(status_code=404, detail=f"Unknown station_id: {station_id}")

    rec = state.recommendations.get(payload.recommendation_id)
    if rec is None:
        raise HTTPException(status_code=404, detail="Recommendation not found")

    station = state.stations[station_id]
    decision = payload.resolved_decision

    if decision == "accept":
        rec.status = "accepted"
        station["feeder_bus"]["held_for_train"] = True
        station["feeder_bus"]["hold_minutes"] = rec.hold_minutes or 3
        station["surge_level"] = "optimal"
        state.active_driver_station_id = station_id
        state.active_driver_dispatch = {
            "station_id": station_id,
            "station_name": station["name"],
            "corridor": station["auto_pool"]["corridor"],
            "eta_minutes": rec.next_train_eta_min,
            "driver_accepted": False,
            "accepted_drivers": 0,
            "recommendation_id": rec.id,
        }
        try:
            redis_cache.set_active_dispatch(state.active_driver_dispatch)
        except Exception:
            pass
    else:
        rec.status = "dismissed"

    state.touch()
    _persist_station(station_id, station)
    try:
        redis_cache.set_recommendation(rec.id, rec.model_dump())
    except Exception:
        pass
    _persist_dispatch_action(rec.id, decision, station_id)

    return {
        "recommendation": rec.model_dump(),
        "station": station,
        "state": state.snapshot(),
    }


@app.post("/api/driver/accept")
def driver_accept(payload: DriverAcceptRequest) -> Dict[str, Any]:
    if payload.station_id not in state.stations:
        raise HTTPException(status_code=404, detail=f"Unknown station_id: {payload.station_id}")

    station = state.stations[payload.station_id]
    station["auto_pool"]["incoming_drivers"] += 1
    if payload.corridor:
        station["auto_pool"]["corridor"] = payload.corridor

    state.active_driver_station_id = payload.station_id
    dispatch = {
        "station_id": payload.station_id,
        "station_name": station["name"],
        "corridor": station["auto_pool"]["corridor"],
        "eta_minutes": payload.eta_minutes,
        "driver_id": payload.driver_id,
        "driver_accepted": True,
        "accepted_drivers": station["auto_pool"]["incoming_drivers"],
        "accepted_at": datetime.now(timezone.utc).isoformat(),
    }
    state.active_driver_dispatch = dispatch
    state.touch()

    _persist_station(payload.station_id, station)
    _persist_driver_accept(payload.station_id, dispatch)

    return {
        "station": station,
        "active_driver_dispatch": state.active_driver_dispatch,
        "state": state.snapshot(),
    }


@app.post("/api/driver/complete")
def driver_complete(payload: DriverCompleteRequest) -> Dict[str, Any]:
    if payload.station_id not in state.stations:
        raise HTTPException(status_code=404, detail=f"Unknown station_id: {payload.station_id}")

    station = state.stations[payload.station_id]
    station["auto_pool"]["incoming_drivers"] = max(1, station["auto_pool"]["incoming_drivers"] - 1)
    if (
        state.active_driver_dispatch
        and state.active_driver_dispatch.get("station_id") == payload.station_id
    ):
        state.active_driver_dispatch = None

    state.touch()
    try:
        redis_cache.delete_active_dispatch()
    except Exception:
        pass
    _persist_station(payload.station_id, station)
    return {
        "station": station,
        "active_driver_dispatch": state.active_driver_dispatch,
        "state": state.snapshot(),
    }


@app.post("/api/rider/destination")
def rider_destination(payload: RiderDestinationRequest) -> Dict[str, Any]:
    if payload.station_id not in state.stations:
        raise HTTPException(status_code=404, detail=f"Unknown station_id: {payload.station_id}")

    station = state.stations[payload.station_id]
    splits: Dict[str, int] = station["destination_splits"]

    if payload.destination not in splits:
        splits[payload.destination] = 10
    else:
        splits[payload.destination] += 12

    total = sum(splits.values())
    normalized: Dict[str, int] = {}
    running = 0
    keys = list(splits.keys())
    for idx, k in enumerate(keys):
        if idx == len(keys) - 1:
            normalized[k] = max(1, 100 - running)
        else:
            val = max(1, round((splits[k] / total) * 100))
            normalized[k] = val
            running += val

    station["destination_splits"] = normalized
    station["auto_pool"]["corridor"] = payload.destination
    state.touch()

    _persist_station(payload.station_id, station)
    _persist_rider_signal(payload.station_id, payload.destination, "destination")

    return {
        "station": station,
        "state": state.snapshot(),
    }


@app.post("/api/rider/join-pool")
def rider_join_pool(payload: RiderJoinPoolRequest) -> Dict[str, Any]:
    if payload.station_id not in state.stations:
        raise HTTPException(status_code=404, detail=f"Unknown station_id: {payload.station_id}")

    station = state.stations[payload.station_id]
    pool = station["auto_pool"]
    if payload.destination:
        pool["corridor"] = payload.destination

    if payload.leave:
        pool["seats_filled"] = max(0, pool["seats_filled"] - 1)
    elif pool["seats_filled"] < pool["seats_total"]:
        pool["seats_filled"] += 1

    state.touch()

    _persist_station(payload.station_id, station)
    _persist_rider_signal(payload.station_id, payload.destination or pool["corridor"], "join_pool")

    return {
        "station": station,
        "state": state.snapshot(),
    }


@app.post("/api/trips/complete")
def complete_trip(
    station_id: str = Form(...),
    destination: str = Form(...),
    wait_minutes: int = Form(0),
    fare_inr: int = Form(0),
    mode: str = Form("shared_auto"),
) -> Dict[str, Any]:
    """Feedback-loop endpoint: record a completed trip to sharpen forecasts."""
    if station_id not in state.stations:
        raise HTTPException(status_code=404, detail=f"Unknown station_id: {station_id}")

    try:
        trip = mongo_store.insert_trip(
            {
                "station_id": station_id,
                "destination": destination,
                "wait_minutes": wait_minutes,
                "fare_inr": fare_inr,
                "mode": mode,
            }
        )
    except Exception as exc:
        logger.warning("[FeederPulse] mongo insert_trip failed: %s", exc)
        trip = f"trip-{uuid.uuid4().hex[:8]}"
    try:
        redis_cache.set_station(station_id, state.stations[station_id])
    except Exception:
        pass
    try:
        kafka_service.publish(
            "feederpulse.trip.complete",
            station_id,
            {
                "station_id": station_id,
                "destination": destination,
                "wait_minutes": wait_minutes,
                "fare_inr": fare_inr,
                "mode": mode,
                "trip_id": trip,
                "ts": state.last_sync_at,
            },
        )
    except Exception as exc:
        logger.warning("[FeederPulse] kafka publish trip.complete failed: %s", exc)

    return {
        "trip_id": trip,
        "station_id": station_id,
        "destination": destination,
        "recorded": True,
    }


@app.get("/api/events")
def recent_events(limit: int = 200) -> Dict[str, Any]:
    """Planner-facing event log from MongoDB."""
    try:
        events = mongo_store.get_recent_events(limit=limit)
    except Exception as exc:
        logger.warning("[FeederPulse] mongo get_recent_events failed: %s", exc)
        events = []
    return {"events": events, "count": len(events)}


# ---------------------------------------------------------------------------
# Single-URL Production SPA Static File Serving (serves frontend/dist on port)
# ---------------------------------------------------------------------------
def _resolve_frontend_dist() -> Optional[Path]:
    env_dir = os.getenv("FRONTEND_DIST")
    candidates = [
        Path(env_dir) if env_dir else None,
        Path("/app/frontend/dist"),
        Path(__file__).resolve().parents[2] / "frontend" / "dist",
        Path(__file__).resolve().parents[1] / "frontend" / "dist",
    ]
    for path in candidates:
        if path and (path / "index.html").is_file():
            return path.resolve()
    return None


FRONTEND_DIST = _resolve_frontend_dist()

if FRONTEND_DIST is not None:
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="frontend-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str) -> FileResponse:
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")

        if full_path:
            candidate = (FRONTEND_DIST / full_path).resolve()
            if candidate.is_relative_to(FRONTEND_DIST) and candidate.is_file():
                return FileResponse(candidate)

        return FileResponse(FRONTEND_DIST / "index.html")
