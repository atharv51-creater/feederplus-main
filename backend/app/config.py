from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from google import genai

# Load backend/.env if present
_ENV_PATH = Path(__file__).resolve().parents[1] / ".env"
load_dotenv(dotenv_path=_ENV_PATH, override=False)
load_dotenv(override=False)


def _env_list(name: str, default: str = "") -> list[str]:
    raw = os.getenv(name, default)
    if not raw:
        return []
    return [item.strip() for item in raw.split(",") if item.strip()]


@dataclass(frozen=True)
class GeminiSettings:
    api_key: Optional[str]
    reasoning_model: str
    vision_model: str
    tts_model: str


@dataclass(frozen=True)
class KafkaSettings:
    bootstrap_servers: str
    topics: dict[str, str]
    consumer_group: str


@dataclass(frozen=True)
class RedisSettings:
    host: str
    port: int
    db: int
    password: Optional[str]


@dataclass(frozen=True)
class MongoSettings:
    uri: str
    db: str


@dataclass(frozen=True)
class AppSettings:
    gemini: GeminiSettings
    kafka: KafkaSettings
    redis: RedisSettings
    mongo: MongoSettings
    port: int


def get_gemini_settings() -> GeminiSettings:
    api_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip() or None
    if api_key == "your_gemini_api_key_here":
        api_key = None

    return GeminiSettings(
        api_key=api_key,
        reasoning_model=os.getenv("GEMINI_REASONING_MODEL", "gemini-4-hydrogen").strip(),
        vision_model=os.getenv("GEMINI_VISION_MODEL", "gemini-3.5-flash-lite").strip(),
        tts_model=os.getenv("GEMINI_TTS_MODEL", "gemini-3.8-flash-lite-tts").strip(),
    )


def get_kafka_settings() -> KafkaSettings:
    return KafkaSettings(
        bootstrap_servers=os.getenv("KAFKA_BOOTSTRAP_SERVERS", "localhost:9092").strip(),
        topics={
            "camera_frames": os.getenv("KAFKA_TOPIC_CAMERA_FRAMES", "feederpulse.camera-frames.raw").strip(),
            "perception": os.getenv("KAFKA_TOPIC_PERCEPTION", "feederpulse.perception.result").strip(),
            "surge": os.getenv("KAFKA_TOPIC_SURGE", "feederpulse.surge.forecast").strip(),
            "dispatch_rec": os.getenv("KAFKA_TOPIC_DISPATCH_REC", "feederpulse.dispatch.recommendation").strip(),
            "dispatch_action": os.getenv("KAFKA_TOPIC_DISPATCH_ACTION", "feederpulse.dispatch.action").strip(),
            "driver_accept": os.getenv("KAFKA_TOPIC_DRIVER_ACCEPT", "feederpulse.driver.accept").strip(),
            "rider_destination": os.getenv("KAFKA_TOPIC_RIDER_DESTINATION", "feederpulse.rider.destination").strip(),
            "rider_join_pool": os.getenv("KAFKA_TOPIC_RIDER_JOIN_POOL", "feederpulse.rider.join-pool").strip(),
        },
        consumer_group=os.getenv("KAFKA_CONSUMER_GROUP", "feederpulse-backend").strip(),
    )


def get_redis_settings() -> RedisSettings:
    return RedisSettings(
        host=os.getenv("REDIS_HOST", "localhost").strip(),
        port=int(os.getenv("REDIS_PORT", "6379") or "6379"),
        db=int(os.getenv("REDIS_DB", "0") or "0"),
        password=os.getenv("REDIS_PASSWORD") or None,
    )


def get_mongo_settings() -> MongoSettings:
    return MongoSettings(
        uri=os.getenv("MONGODB_URI", "mongodb://localhost:27017").strip(),
        db=os.getenv("MONGODB_DB", "feederpulse").strip(),
    )


def get_app_settings() -> AppSettings:
    return AppSettings(
        gemini=get_gemini_settings(),
        kafka=get_kafka_settings(),
        redis=get_redis_settings(),
        mongo=get_mongo_settings(),
        port=int(os.getenv("PORT", "8080") or "8080"),
    )


def get_genai_client(api_version: Optional[str] = None, timeout_ms: int = 20000) -> Optional[genai.Client]:
    settings = get_gemini_settings()
    if not settings.api_key:
        return None
    http_options: dict[str, object] = {"timeout": timeout_ms}
    if api_version:
        http_options["api_version"] = api_version
    return genai.Client(api_key=settings.api_key, http_options=http_options)
