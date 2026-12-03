from __future__ import annotations

import json
import logging
from typing import Any, Dict, Optional

from google.genai import types
from pydantic import BaseModel

from app.config import get_gemini_settings, get_genai_client
from app.models import ForecastWindow, PerceptionResult, SeverityLevel

logger = logging.getLogger("uvicorn.error")


class _ForecastAndDispatchPlan(BaseModel):
    forecast: ForecastWindow
    title: str
    rationale: str
    action_type: str
    hold_minutes: Optional[int] = None
    extra_autos: int = 2
    synced_badge_text: str


def build_surge_forecast(
    station: Dict[str, Any],
    perception: PerceptionResult,
) -> Dict[str, Any]:
    """Combine camera perception with Pune Metro timetable & PMPML feeder data via generate_content."""
    client = get_genai_client()
    settings = get_gemini_settings()
    bus_route = station["feeder_bus"]["route"]
    eta = station["next_train_eta_min"]

    if client is not None:
        prompt = (
            "You are Pune Metro's last-mile dispatch planner. Combine the platform perception data with the "
            "seeded timetable and PMPML feeder bus data to produce a 15-minute surge forecast and 1 concise action.\n"
            f"Station: {station['name']} ({station['line_name']})\n"
            f"Next train ETA: {eta} min, Headway: {station['headway_min']} min\n"
            f"Feeder Bus: {bus_route} serving {station['feeder_bus']['corridor']}\n"
            f"Destination splits (%): {json.dumps(station['destination_splits'])}\n"
            f"Perception: {perception.model_dump_json()}\n"
            "Rules:\n"
            "- action_type must be one of: 'hold_bus', 'dispatch_extra_feeder', 'stage_shared_autos'\n"
            "- title must be crisp and actionable, e.g., 'Hold PMPML Bus 214 at Balewadi for 3 min' or "
            "'Dispatch 1 extra feeder to Hinjawadi Phase 2'\n"
            "- synced_badge_text must be concise, e.g., 'Synced · Bus 214 Held'\n"
            "- top_corridors must list up to 3 destination strings."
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
                        response_schema=_ForecastAndDispatchPlan,
                        thinking_config=types.ThinkingConfig(thinking_level=thinking_lvl),  # type: ignore[arg-type]
                    ),
                )
                if response.text:
                    parsed = _ForecastAndDispatchPlan.model_validate_json(response.text)
                    data = parsed.model_dump()
                    valid_actions = {"hold_bus", "dispatch_extra_feeder", "stage_shared_autos"}
                    if data.get("action_type") not in valid_actions:
                        data["action_type"] = "hold_bus"
                    data["extra_autos"] = max(0, int(data.get("extra_autos") or 0))
                    data["used_live_gemini"] = True
                    data["model_used"] = model_name
                    return data
            except Exception as exc:
                logger.warning("[FeederPulse] forecast.py Gemini error (%s): %s", model_name, exc)

    # Deterministic structured fallback using live station state + perception
    predicted = max(perception.estimated_exit_count, station["baseline_exits"])
    gap = max(0, predicted - 110)
    severity: SeverityLevel = (
        "high" if predicted >= 155 or perception.density_level == "high"
        else "moderate" if predicted >= 100 or perception.density_level == "moderate"
        else "optimal"
    )
    top_corridors = [
        k for k, _ in sorted(station["destination_splits"].items(), key=lambda kv: kv[1], reverse=True)
    ][:3]

    if gap >= 60:
        action_type = "dispatch_extra_feeder"
        title = f"Dispatch 1 extra feeder to {station['short_name']}"
        synced_badge = f"Synced · Extra Feeder + {bus_route.replace('PMPML ', 'Bus ')} Held"
        hold_min = 3
        extra_autos = 4
    else:
        action_type = "hold_bus"
        title = f"Hold {bus_route} at {station['short_name']} for 3 min"
        synced_badge = f"Synced · {bus_route.replace('PMPML ', 'Bus ')} Held"
        hold_min = 3
        extra_autos = 2

    forecast = ForecastWindow(
        window_minutes=15,
        next_train_eta_min=eta,
        predicted_exiting_passengers=predicted,
        feeder_capacity_gap=gap,
        surge_level=severity,
        top_corridors=top_corridors,
    )
    return {
        "forecast": forecast.model_dump(),
        "title": title,
        "rationale": (
            f"{predicted} exiting riders projected in {eta} min; {bus_route} capacity gap of {gap} "
            f"across {', '.join(top_corridors[:2])}."
        ),
        "action_type": action_type,
        "hold_minutes": hold_min,
        "extra_autos": extra_autos,
        "synced_badge_text": synced_badge,
        "used_live_gemini": False,
    }
