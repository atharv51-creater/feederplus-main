from __future__ import annotations

import base64
import io
import logging
import wave
from typing import Optional, Tuple

from google.genai import types

from app.config import get_gemini_settings, get_genai_client
from app.models import MultilingualAlert

logger = logging.getLogger("uvicorn.error")

_LANG_BCP47 = {
    "mr": "mr-IN",
    "hi": "hi-IN",
    "en": "en-IN",
}


def generate_driver_alerts(
    station_short_name: str,
    eta_min: int,
    top_corridor: str,
    severity: str,
) -> MultilingualAlert:
    """Produce concise, voice-ready Marathi, Hindi, and English driver dispatch alerts via generate_content."""
    client = get_genai_client()
    settings = get_gemini_settings()

    if client is not None:
        prompt = (
            "Write a short, high-clarity 1-line voice dispatch alert for a Pune shared-auto driver in 3 languages "
            "(English in 'en', pure Hindi in Devanagari in 'hi', pure Marathi in Devanagari in 'mr'). Keep each under 15 words and write all words naturally in each target script.\n"
            f"Station Exit: {station_short_name}\n"
            f"Arrival Surge In: {eta_min} min\n"
            f"Top Destination: {top_corridor}\n"
            f"Demand Level: {severity}\n"
            "Example English format: 'Balewadi Exit · High demand in 8 min · Shared rides to Baner'"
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
                        response_schema=MultilingualAlert,
                        thinking_config=types.ThinkingConfig(thinking_level=thinking_lvl),  # type: ignore[arg-type]
                    ),
                )
                if response.text:
                    return MultilingualAlert.model_validate_json(response.text)
            except Exception as exc:
                logger.warning("[FeederPulse] comms.py Gemini alert error (%s): %s", model_name, exc)

    demand_en = "High demand" if severity == "high" else "Steady demand"
    demand_hi = "ज़्यादा भीड़" if severity == "high" else "सामान्य से अधिक भीड़"
    demand_mr = "जास्त गर्दी" if severity == "high" else "मध्यम गर्दी"

    return MultilingualAlert(
        en=f"{station_short_name} Exit · {demand_en} in {eta_min} min · Shared rides to {top_corridor}",
        hi=f"{station_short_name} एग्ज़िट · {eta_min} मिनट में {demand_hi} · {top_corridor} के लिए शेयर ऑटो",
        mr=f"{station_short_name} गेट · {eta_min} मिनिटांत {demand_mr} · {top_corridor} कडे शेअर रिक्षा",
    )


def _pcm_l16_to_wav(pcm_bytes: bytes, sample_rate: int = 24000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


def synthesize_driver_tts(text: str, lang: str = "mr") -> Optional[Tuple[bytes, str]]:
    """Generate spoken audio bytes for the driver alert using GEMINI_TTS_MODEL on v1beta."""
    client_beta = get_genai_client(api_version="v1beta", timeout_ms=15000)
    if client_beta is None:
        return None

    settings = get_gemini_settings()
    tts_models = []
    for m in (settings.tts_model, "gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"):
        if m and m not in tts_models:
            tts_models.append(m)

    for tts_model in tts_models:
        # 1) Interactions API (v1beta) with speech_metadata + speech_config
        try:
            interaction = client_beta.interactions.create(
                model=tts_model,
                input=[
                    {
                        "type": "user_input",
                        "content": [
                            {
                                "type": "text",
                                "text": text,
                                "annotations": [
                                    {
                                        "type": "speech_metadata",
                                        "style": "Clear, brisk Indian transit dispatcher voice",
                                    }
                                ],
                            }
                        ],
                    }
                ],
                response_format={"type": "audio"},
                generation_config={"speech_config": [{"voice": "Kore"}]},
                store=False,
            )
            audio = getattr(interaction, "output_audio", None)
            if audio and getattr(audio, "data", None):
                raw = audio.data
                audio_bytes = base64.b64decode(raw) if isinstance(raw, str) else bytes(raw)
                mime_type = getattr(audio, "mime_type", None) or "audio/wav"
                if audio_bytes:
                    logger.info("[FeederPulse] /api/tts -> LIVE GEMINI INTERACTIONS (model=%s, lang=%s)", tts_model, lang)
                    return audio_bytes, mime_type
        except Exception as exc:
            logger.warning("[FeederPulse] TTS speech_config fallback (%s): %s", tts_model, exc)

        # 2) Interactions API (v1beta) simple audio modality fallback
        try:
            interaction = client_beta.interactions.create(
                model=tts_model,
                input=text,
                response_modalities=["audio"],
                store=False,
            )
            audio = getattr(interaction, "output_audio", None)
            if audio and getattr(audio, "data", None):
                raw = audio.data
                audio_bytes = base64.b64decode(raw) if isinstance(raw, str) else bytes(raw)
                mime_type = getattr(audio, "mime_type", None) or "audio/wav"
                if audio_bytes:
                    logger.info("[FeederPulse] /api/tts -> LIVE GEMINI INTERACTIONS SIMPLE (model=%s, lang=%s)", tts_model, lang)
                    return audio_bytes, mime_type
        except Exception as exc:
            logger.warning("[FeederPulse] /api/tts -> FALLBACK (%s): %s", tts_model, exc)

    return None
