from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from google.genai import types
from pydantic import BaseModel, Field

from app.config import get_gemini_settings, get_genai_client
from app.models import ChatMessage, ChatResponse

logger = logging.getLogger("uvicorn.error")


class _GeminiChatOutput(BaseModel):
    headline: str
    points: List[str] = Field(default_factory=list, max_length=4)
    action: str
    suggested_station_id: Optional[str] = None


def _format_systematic_reply(headline: str, points: List[str], action: str) -> str:
    lines = [f"**{headline.strip()}**"]
    for pt in points[:4]:
        cleaned = pt.strip().lstrip("•-* ").strip()
        if cleaned:
            lines.append(f"• {cleaned}")
    if action.strip():
        lines.append(f"→ **Action:** {action.strip()}")
    return "\n".join(lines)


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
            points = [
                f"{s['short_name']} ({s['line_name']}): {s['baseline_exits']} exits · Train in {s['next_train_eta_min']} min"
                for s in high_stations[:3]
            ]
            top_rec = next((r for r in pending_recs if r.get("station_id") == top["id"]), None)
            action = top_rec["title"] if top_rec else f"Hold {top['feeder_bus']['route']} and stage shared autos to {top['auto_pool']['corridor']}"
            return ChatResponse(
                reply=_format_systematic_reply("Top Surge Stations", points, action),
                suggested_station_id=top["id"],
                is_fallback=True,
                model_used="local-state-fallback",
            )
        return ChatResponse(
            reply=_format_systematic_reply(
                "Corridor Status: Balanced",
                ["No active high-surge stations detected across Pink, Purple, or Aqua lines."],
                "Keep standard feeder headways active.",
            ),
            suggested_station_id=active["id"] if active else None,
            is_fallback=True,
            model_used="local-state-fallback",
        )

    if any(k in q for k in ("hold", "bus", "feeder", "dispatch", "action", "pending")):
        if pending_recs:
            points = [
                f"{r['station_name'].split(' (')[0]}: {r['title']} ({r['estimated_exits']} exits · {r['next_train_eta_min']}m)"
                for r in pending_recs[:3]
            ]
            top_rec = pending_recs[0]
            return ChatResponse(
                reply=_format_systematic_reply(
                    f"Pending Dispatch Queue ({len(pending_recs)})",
                    points,
                    f"Accept {top_rec['title']} on Live Action Rail.",
                ),
                suggested_station_id=top_rec["station_id"],
                is_fallback=True,
                model_used="local-state-fallback",
            )
        return ChatResponse(
            reply=_format_systematic_reply(
                "Feeder Buses Synced",
                ["All pending feeder holds have been resolved."],
                "Monitor incoming trains or run Scan Coach for fresh counts.",
            ),
            suggested_station_id=active["id"] if active else None,
            is_fallback=True,
            model_used="local-state-fallback",
        )

    matched = next(
        (s for s in stations if s["short_name"].lower() in q or s["id"].lower() in q),
        active,
    )
    if matched:
        top_dest = max(matched["destination_splits"].items(), key=lambda kv: kv[1])
        bus = matched["feeder_bus"]
        pool = matched["auto_pool"]
        points = [
            f"Demand: {matched['surge_level'].title()} · {matched['baseline_exits']} exits · Train ETA {matched['next_train_eta_min']} min",
            f"Feeder Bus: {bus['route']} ({'Held ' + str(bus['hold_minutes']) + 'm' if bus['held_for_train'] else 'On schedule'})",
            f"Shared Auto: ₹{pool['fare_inr']} to {pool['corridor']} ({pool['seats_filled']}/{pool['seats_total']} seats · {pool['incoming_drivers']} drivers)",
            f"Top Destination: {top_dest[0]} ({top_dest[1]}% share)",
        ]
        rec = next((r for r in pending_recs if r.get("station_id") == matched["id"]), None)
        action = rec["title"] if rec else f"Keep {bus['route']} synced with {matched['next_train_eta_min']}-min train arrival."
        return ChatResponse(
            reply=_format_systematic_reply(
                f"{matched['short_name']} · {matched['line_name']}",
                points,
                action,
            ),
            suggested_station_id=matched["id"],
            is_fallback=True,
            model_used="local-state-fallback",
        )

    return ChatResponse(
        reply=_format_systematic_reply(
            "Pulse AI Ready",
            ["Ask about station surges, feeder bus holds, or shared-auto availability."],
            "Try asking: 'Worst surge?' or 'Hold which bus?'",
        ),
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
    """Answer dispatcher/commuter questions quickly in structured format via Gemini."""
    stations: List[Dict[str, Any]] = snapshot.get("stations", [])
    recommendations: List[Dict[str, Any]] = snapshot.get("recommendations", [])

    # Fast 4.5s timeout so chat never stalls
    client = get_genai_client(timeout_ms=4500)
    if client is None:
        return _build_local_fallback_reply(message, stations, recommendations, station_id)

    settings = get_gemini_settings()
    station_ids = {s["id"] for s in stations}

    # Build a compact context (~250 tokens) for sub-2s Gemini latency
    active = next((s for s in stations if s["id"] == station_id), stations[0] if stations else None)
    relevant_stations = [
        s
        for s in stations
        if s["id"] == station_id
        or s.get("surge_level") in ("high", "moderate")
        or s["short_name"].lower() in message.lower()
        or (line_filter and line_filter != "all" and s.get("line_id") == line_filter)
    ][:10]
    if active and active not in relevant_stations:
        relevant_stations.insert(0, active)

    station_lines = [
        f"{s['id']} ({s['short_name']}, {s['line_id']}): surge={s['surge_level']}, exits={s['baseline_exits']}, "
        f"eta={s['next_train_eta_min']}m, bus={s['feeder_bus']['route']}({'held' if s['feeder_bus']['held_for_train'] else 'ontime'}), "
        f"auto={s['auto_pool']['corridor']} ₹{s['auto_pool']['fare_inr']} {s['auto_pool']['seats_filled']}/{s['auto_pool']['seats_total']} ({s['auto_pool']['incoming_drivers']} drivers)"
        for s in relevant_stations
    ]
    rec_lines = [
        f"{r['station_id']} [{r['status']}/{r['severity']}]: {r['title']} ({r['estimated_exits']} exits, {r['next_train_eta_min']}m)"
        for r in recommendations[:6]
        if r.get("status") != "dismissed"
    ]

    recent_history = [f"{m.role}: {m.content[:120]}" for m in (history or [])[-2:]]

    prompt = (
        "You are Pulse AI, Pune Metro's last-mile dispatch assistant.\n"
        "Respond concisely in structured fields:\n"
        "- headline: short 3-6 word title\n"
        "- points: 2 to 4 crisp bullet strings with exact numbers (exits, ETAs, bus route, fare)\n"
        "- action: 1 clear recommended next step\n"
        "- suggested_station_id: exact station id from the list below if relevant, else null\n"
        f"Line filter: {line_filter or 'all'} | Selected: {station_id or 'balewadi'}\n"
        "Stations:\n" + "\n".join(station_lines) + "\n"
        "Pending/Active Actions:\n" + ("\n".join(rec_lines) or "None") + "\n"
        + ("Recent:\n" + "\n".join(recent_history) + "\n" if recent_history else "")
        + f"Question: {message}"
    )

    candidate_models = []
    for m in (settings.reasoning_model, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"):
        if m and m not in candidate_models:
            candidate_models.append(m)

    # Try at most 2 fast lite models so total response stays fast
    for model_name in candidate_models[:2]:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=_GeminiChatOutput,
                    thinking_config=types.ThinkingConfig(thinking_level="minimal"),
                ),
            )
            if response.text:
                parsed = _GeminiChatOutput.model_validate_json(response.text)
                suggested = parsed.suggested_station_id if parsed.suggested_station_id in station_ids else None
                formatted = _format_systematic_reply(parsed.headline, parsed.points, parsed.action)
                return ChatResponse(
                    reply=formatted,
                    suggested_station_id=suggested,
                    is_fallback=False,
                    model_used=model_name,
                )
        except Exception as exc:
            logger.warning("[FeederPulse] chatbot.py Gemini error (%s): %s", model_name, exc)

    return _build_local_fallback_reply(message, stations, recommendations, station_id)
