from __future__ import annotations

import json
import logging
import socket
import threading
from typing import Any, Optional

import redis
from redis.exceptions import RedisError

from app.config import get_redis_settings

logger = logging.getLogger("uvicorn.error")


class _InMemoryCache:
    """Thread-safe in-memory fallback cache when Redis is unavailable."""

    def __init__(self) -> None:
        self._store: dict[str, tuple[Any, Optional[float]]] = {}
        self._lock = threading.RLock()

    def get(self, key: str) -> Optional[Any]:
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            value, expiry = entry
            if expiry is not None and __import__("time").time() > expiry:
                self._store.pop(key, None)
                return None
            return value

    def set(self, key: str, value: Any, ttl_seconds: Optional[int] = None) -> None:
        import time as _time

        expiry = (_time.time() + ttl_seconds) if ttl_seconds else None
        with self._lock:
            self._store[key] = (value, expiry)

    def delete(self, key: str) -> None:
        with self._lock:
            self._store.pop(key, None)

    def exists(self, key: str) -> bool:
        return self.get(key) is not None


class RedisCache:
    """Fast caching layer backed by Redis with in-memory fallback.

    Keys:
      fp:station:{station_id}      -> station state JSON (TTL 60s)
      fp:stations:all              -> all stations snapshot (TTL 30s)
      fp:rec:{rec_id}              -> recommendation JSON (TTL 300s)
      fp:active-dispatch           -> active driver dispatch JSON (TTL 120s)
      fp:surge:{station_id}        -> latest surge forecast JSON (TTL 300s)
    """

    TTL_STATION = 60
    TTL_STATIONS_ALL = 30
    TTL_RECOMMENDATION = 300
    TTL_ACTIVE_DISPATCH = 120
    TTL_SURGE = 300

    def __init__(self) -> None:
        settings = get_redis_settings()
        self._client: Optional[redis.Redis] = None
        self._fallback = _InMemoryCache()
        self.available = False
        self._connect()

    def _connect(self) -> None:
        settings = get_redis_settings()
        if not settings.host or settings.host.lower() == "none":
            logger.info("[FeederPulse] Redis disabled — using in-memory fallback")
            self.available = False
            self._client = None
            return
        try:
            with socket.create_connection((settings.host, settings.port), timeout=1.2):
                pass
            self._client = redis.Redis(
                host=settings.host,
                port=settings.port,
                db=settings.db,
                password=settings.password,
                socket_connect_timeout=1.2,
                socket_timeout=1.2,
                decode_responses=True,
            )
            self._client.ping()
            self.available = True
            logger.info(
                "[FeederPulse] Redis cache connected to %s:%s",
                settings.host,
                settings.port,
            )
        except RedisError as exc:
            logger.warning(
                "[FeederPulse] Redis unavailable (%s:%s): %s — using in-memory fallback",
                settings.host,
                settings.port,
                exc,
            )
            self.available = False
            self._client = None
        except Exception as exc:
            logger.warning("[FeederPulse] Redis init failed: %s — using in-memory fallback", exc)
            self.available = False
            self._client = None

    # ------------------------------------------------------------------ helpers
    def _key_station(self, station_id: str) -> str:
        return f"fp:station:{station_id}"

    def _key_stations_all(self) -> str:
        return "fp:stations:all"

    def _key_rec(self, rec_id: str) -> str:
        return f"fp:rec:{rec_id}"

    def _key_active_dispatch(self) -> str:
        return "fp:active-dispatch"

    def _key_surge(self, station_id: str) -> str:
        return f"fp:surge:{station_id}"

    # ------------------------------------------------------------------ station
    def get_station(self, station_id: str) -> Optional[dict[str, Any]]:
        return self._get_json(self._key_station(station_id))

    def set_station(self, station_id: str, data: dict[str, Any], ttl: Optional[int] = None) -> None:
        self._set_json(self._key_station(station_id), data, ttl or self.TTL_STATION)

    def delete_station(self, station_id: str) -> None:
        self._delete(self._key_station(station_id))

    # ------------------------------------------------------------------ all stations
    def get_stations_all(self) -> Optional[dict[str, Any]]:
        return self._get_json(self._key_stations_all())

    def set_stations_all(self, data: dict[str, Any], ttl: Optional[int] = None) -> None:
        self._set_json(self._key_stations_all(), data, ttl or self.TTL_STATIONS_ALL)

    def delete_stations_all(self) -> None:
        self._delete(self._key_stations_all())

    # ------------------------------------------------------------------ recommendations
    def get_recommendation(self, rec_id: str) -> Optional[dict[str, Any]]:
        return self._get_json(self._key_rec(rec_id))

    def set_recommendation(self, rec_id: str, data: dict[str, Any], ttl: Optional[int] = None) -> None:
        self._set_json(self._key_rec(rec_id), data, ttl or self.TTL_RECOMMENDATION)

    # ------------------------------------------------------------------ active dispatch
    def get_active_dispatch(self) -> Optional[dict[str, Any]]:
        return self._get_json(self._key_active_dispatch())

    def set_active_dispatch(self, data: dict[str, Any], ttl: Optional[int] = None) -> None:
        self._set_json(self._key_active_dispatch(), data, ttl or self.TTL_ACTIVE_DISPATCH)

    def delete_active_dispatch(self) -> None:
        self._delete(self._key_active_dispatch())

    # ------------------------------------------------------------------ surge forecast
    def get_surge(self, station_id: str) -> Optional[dict[str, Any]]:
        return self._get_json(self._key_surge(station_id))

    def set_surge(self, station_id: str, data: dict[str, Any], ttl: Optional[int] = None) -> None:
        self._set_json(self._key_surge(station_id), data, ttl or self.TTL_SURGE)

    # ------------------------------------------------------------------ primitives
    def _get_json(self, key: str) -> Optional[dict[str, Any]]:
        if self._client is not None and self.available:
            try:
                raw = self._client.get(key)
                if raw is None:
                    return None
                return json.loads(raw)
            except Exception as exc:
                logger.warning("[FeederPulse] Redis get failed (%s): %s", key, exc)
                self.available = False
        return self._fallback.get(key)

    def _set_json(self, key: str, data: dict[str, Any], ttl: int) -> None:
        if self._client is not None and self.available:
            try:
                payload = json.dumps(data, default=str)
                self._client.setex(key, ttl, payload)
                return
            except Exception as exc:
                logger.warning("[FeederPulse] Redis set failed (%s): %s", key, exc)
                self.available = False
        self._fallback.set(key, data, ttl_seconds=ttl)

    def _delete(self, key: str) -> None:
        if self._client is not None and self.available:
            try:
                self._client.delete(key)
                return
            except Exception as exc:
                logger.warning("[FeederPulse] Redis delete failed (%s): %s", key, exc)
                self.available = False
        self._fallback.delete(key)


redis_cache = RedisCache()
