from __future__ import annotations

import logging
from typing import Optional

from google.genai import types

from app.config import get_gemini_settings, get_genai_client
from app.models import PerceptionResult

logger = logging.getLogger("uvicorn.error")


def analyze_platform_frame(
    image_bytes: bytes,
    mime_type: str,
    station_name: str,
    line_name: str,
) -> Optional[PerceptionResult]:
    """Use Gemini vision model via generate_content + JSON schema to count crowd density & context."""
    client = get_genai_client()
    if client is None:
        return None

    settings = get_gemini_settings()
    prompt = (
        f"You are analyzing a live CCTV / mobile snapshot from Pune Metro station '{station_name}' ({line_name}). "
        "Estimate the visible exiting or waiting commuter crowd count, classify density_level as 'high', 'moderate', "
        "or 'optimal', identify 2-4 short context_tags (e.g., 'Peak office rush', 'Light rain', 'Escalator queue', "
        "'IT shift change'), summarize weather_or_condition, and write a concise 1-sentence visual_summary."
    )

    candidate_models = []
    for m in (settings.vision_model, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"):
        if m and m not in candidate_models:
            candidate_models.append(m)

    for model_name in candidate_models:
        try:
            thinking_lvl = "minimal" if "lite" in model_name else "low"
            response = client.models.generate_content(
                model=model_name,
                contents=[
                    types.Part.from_bytes(data=image_bytes, mime_type=mime_type or "image/jpeg"),
                    prompt,
                ],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=PerceptionResult,
                    thinking_config=types.ThinkingConfig(thinking_level=thinking_lvl),  # type: ignore[arg-type]
                ),
            )
            if not response.text:
                logger.warning("[FeederPulse] perception.py empty response from %s", model_name)
                continue
            return PerceptionResult.model_validate_json(response.text)
        except Exception as exc:
            logger.warning("[FeederPulse] perception.py Gemini error (%s): %s", model_name, exc)
    return None
