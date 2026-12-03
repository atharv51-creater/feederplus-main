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
            "(English, Hindi in Devanagari, Marathi in Devanagari). Keep each under 15 words.\n"
            f"Station Exit: {station_short_name}\n"
            f"Arrival Surge In: {eta_min} min\n"
            f"Top Destination: {top_corridor}\n"
            f"Demand Level: {severity}\n"
            "Example English format: 'Balewadi Exit · High demand in 8 min · Shared rides to Baner'"
        )
        try:
            response = client.models.generate_content(
                model=settings.reasoning_model,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=MultilingualAlert,
                ),
            )
            if response.text:
                return MultilingualAlert.model_validate_json(response.text)
        except Exception as exc:
            logger.warning("[FeederPulse] comms.py Gemini alert error (%s): %s", settings.reasoning_model, exc)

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
    """Generate spoken audio bytes for the driver alert using GEMINI_TTS_MODEL."""
    client = get_genai_client()
    if client is None:
        return None

    settings = get_gemini_settings()
    bcp47 = _LANG_BCP47.get(lang, "en-IN")
    tts_model = settings.tts_model

    # 1) Try Interactions API first (recommended for gemini-3.8-flash-lite-tts unary audio/wav)
    try:
        interaction = client.interactions.create(
            model=tts_model,
            input=[
                {
                    "type": "text",
                    "text": text,
                    "annotations": [
                        {
                            "type": "speech_metadata",
                            "speaker": "Kore",
                            "style": "Clear, brisk Indian transit dispatcher voice",
                        }
                    ],
                }
            ],
            response_format={"type": "audio", "mime_type": "audio/wav"},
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
        logger.warning("[FeederPulse] TTS interactions fallback to generate_content (%s): %s", tts_model, exc)

    # 2) Try generate_content with AUDIO modality (supports custom/legacy TTS models if configured)
    try:
        response = client.models.generate_content(
            model=tts_model,
            contents=text,
            config=types.GenerateContentConfig(
                response_modalities=["AUDIO"],
                speech_config=types.SpeechConfig(
                    language_code=bcp47,
                    voice_config=types.VoiceConfig(
                        prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Kore")
                    ),
                ),
            ),
        )
        candidates = getattr(response, "candidates", None) or []
        for cand in candidates:
            parts = getattr(getattr(cand, "content", None), "parts", None) or []
            for part in parts:
                inline = getattr(part, "inline_data", None)
                if inline and getattr(inline, "data", None):
                    raw = inline.data
                    audio_bytes = base64.b64decode(raw) if isinstance(raw, str) else bytes(raw)
                    mime = (getattr(inline, "mime_type", None) or "audio/wav").lower()
                    if "l16" in mime or "pcm" in mime:
                        audio_bytes = _pcm_l16_to_wav(audio_bytes)
                        mime = "audio/wav"
                    if audio_bytes:
                        logger.info("[FeederPulse] /api/tts -> LIVE GEMINI GENERATE_CONTENT (model=%s, lang=%s)", tts_model, lang)
                        return audio_bytes, mime
    except Exception as exc:
        logger.warning("[FeederPulse] /api/tts -> FALLBACK (%s): %s", tts_model, exc)

    return None
