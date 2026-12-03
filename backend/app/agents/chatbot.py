from __future__ import annotations

import json
import logging
from typing import Any, Dict, List, Optional

from google.genai import types
from pydantic import BaseModel

from app.config import get_gemini_settings, get_genai_client
from app.models import ChatMessage, ChatResponse

logger = logging.getLogger("uvicorn.error")


class _GeminiChatOutput(BaseModel):
    reply: str
    suggested_station_id: Optional[str] = None


def _build_local_fallback_reply(
    message: str,
    stations: List[Dict[str, Any]],
    recommendations: List[Dict[str, Any]],
    active_station_id: Optional[str],
) -> ChatResponse:
    q = message.lower()
    active = next((s for s in stations if s["id"] == active_station_id), stations[0] if stations else None)

    high_stations = sorted(
        [s for s in stations if s.get("surge_level") == "high"],
        key=lambda s: s.get("baseline_exits", 0),
        reverse=True,
    )
    pending_recs = [r for r in recommendations if r.get("status") == "pending"]

    if any(k in q for k in ("worst", "high", "surge", "crowded", "busy", "peak")):
        if high_stations:
            top = high_stations[0]
            names = ", ".join(f"{s['short_name']} ({s['baseline_exits']} exits)" for s in high_stations[:3])
            return ChatResponse(
                reply=f"Highest surge right now: {names}. Next train at {top['short_name']} arrives in {top['next_train_eta_min']} min; feeder {top['feeder_bus']['route']} serves {top['auto_pool']['corridor']}.",
                suggested_station_id=top["id"],
                is_fallback=True,
                model_used="local-state-fallback",
            )
        return ChatResponse(
            reply="All corridors are currently balanced with no active high-surge stations.",
            suggested_station_id=active["id"] if active else None,
            is_fallback=True,
            model_used="local-state-fallback",
        )

    if any(k in q for k in ("hold", "bus", "feeder", "dispatch", "action", "pending")):
        if pending_recs:
            rec = pending_recs[0]
            return ChatResponse(
                reply=f"{len(pending_recs)} pending dispatch action(s). Top priority: {rec['title']} ({rec['estimated_exits']} exits in {rec['next_train_eta_min']} min).",
                suggested_station_id=rec["station_id"],
                is_fallback=True,
                model_used="local-state-fallback",
            )
        return ChatResponse(
            reply="No pending feeder holds right now — all active buses are synced.",
            suggested_station_id=active["id"] if active else None,
            is_fallback=True,
            model_used="local-state-fallback",
        )

    for s in stations:
        if s["short_name"].lower() in q or s["id"].lower() in q:
            top_dest = max(s["destination_splits"].items(), key=lambda kv: kv[1])[0]
            return ChatResponse(
                reply=(
                    f"{s['name']} ({s['line_name']}): {s['baseline_exits']} est. exits, next train in {s['next_train_eta_min']} min. "
                    f"Bus {s['feeder_bus']['route']} ({'held' if s['feeder_bus']['held_for_train'] else 'on time'}); auto pool ₹{s['auto_pool']['fare_inr']} to {top_dest} ({s['auto_pool']['seats_filled']}/{s['auto_pool']['seats_total']} seats)."
                ),
                suggested_station_id=s["id"],
                is_fallback=True,
                model_used="local-state-fallback",
            )

    if active:
        return ChatResponse(
            reply=(
                f"{active['short_name']} ({active['line_name']}): {active['surge_level']} demand with {active['baseline_exits']} exits in {active['next_train_eta_min']} min. "
                f"Feeder {active['feeder_bus']['route']} and {active['auto_pool']['incoming_drivers']} shared autos to {active['auto_pool']['corridor']}."
            ),
            suggested_station_id=active["id"],
            is_fallback=True,
            model_used="local-state-fallback",
        )

    return ChatResponse(
        reply="Ask about station surges, feeder bus holds, or shared-auto availability across Pink, Purple, and Aqua lines.",
        is_fallback=True,
        model_used="local-state-fallback",
    )


def answer_dispatcher_query(
    message: str,
    snapshot: Dict[str, Any],
    station_id: Optional[str] = None,
    line_filter: Optional[str] = None,
    history: Optional[List[ChatMessage]] = None,
) -> ChatResponse:
    """Answer dispatcher/commuter questions grounded in live Pune Metro state via Gemini."""
    stations: List[Dict[str, Any]] = snapshot.get("stations", [])
    recommendations: List[Dict[str, Any]] = snapshot.get("recommendations", [])
    active_dispatch = snapshot.get("active_driver_dispatch")

    client = get_genai_client(timeout_ms=15000)
    if client is None:
        return _build_local_fallback_reply(message, stations, recommendations, station_id)

    settings = get_gemini_settings()
    station_ids = {s["id"] for s in stations}

    compact_stations = [
        {
            "id": s["id"],
            "name": s["short_name"],
            "line": s["line_id"],
            "surge": s["surge_level"],
            "exits": s["baseline_exits"],
            "train_eta_min": s["next_train_eta_min"],
            "bus": s["feeder_bus"]["route"],
            "bus_held": s["feeder_bus"]["held_for_train"],
            "auto_corridor": s["auto_pool"]["corridor"],
            "auto_seats": f"{s['auto_pool']['seats_filled']}/{s['auto_pool']['seats_total']}",
            "fare_inr": s["auto_pool"]["fare_inr"],
            "drivers": s["auto_pool"]["incoming_drivers"],
        }
        for s in stations
    ]
    compact_recs = [
        {
            "station_id": r["station_id"],
            "line": r["line_id"],
            "severity": r["severity"],
            "status": r["status"],
            "title": r["title"],
            "exits": r["estimated_exits"],
            "eta_min": r["next_train_eta_min"],
        }
        for r in recommendations[:10]
    ]

    recent_history = [
        f"{m.role.upper()}: {m.content}" for m in (history or [])[-4:]
    ]

    prompt = (
        "You are Pulse AI, the concise Pune Metro last-mile dispatch assistant embedded in the FeederPulse map.\n"
        "Answer the user's question directly in 1–3 crisp sentences using ONLY the live state below. "
        "Include exact numbers (exits, ETAs, bus routes, fares) when relevant. "
        "If a specific station is central to your answer, set suggested_station_id to its exact 'id' from the stations list; otherwise null.\n"
        f"Focused line filter: {line_filter or 'all'}\n"
        f"Selected station id: {station_id or 'balewadi'}\n"
        f"Active driver dispatch: {json.dumps(active_dispatch)}\n"
        f"Live stations: {json.dumps(compact_stations)}\n"
        f"Recommendations: {json.dumps(compact_recs)}\n"
        + (f"Recent chat:\n" + "\n".join(recent_history) + "\n" if recent_history else "")
        + f"User question: {message}"
    )

    candidate_models = []
    for m in (
        settings.reasoning_model,
        settings.vision_model,
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-4-hydrogen",
    ):
        if m and m not in candidate_models:
            candidate_models.append(m)

    for model_name in candidate_models:
        try:
            thinking_lvl = "minimal" if "lite" in model_name else "low"
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=_GeminiChatOutput,
                    thinking_config=types.ThinkingConfig(thinking_level=thinking_lvl),  # type: ignore[arg-type]
                ),
            )
            if response.text:
                parsed = _GeminiChatOutput.model_validate_json(response.text)
                suggested = parsed.suggested_station_id if parsed.suggested_station_id in station_ids else None
                return ChatResponse(
                    reply=parsed.reply.strip(),
                    suggested_station_id=suggested,
                    is_fallback=False,
                    model_used=model_name,
                )
        except Exception as exc:
            logger.warning("[FeederPulse] chatbot.py Gemini error (%s): %s", model_name, exc)

    return _build_local_fallback_reply(message, stations, recommendations, station_id)
