from __future__ import annotations

import logging
import threading
from datetime import datetime, timezone
from typing import Any, Optional

from pymongo import MongoClient, ASCENDING, DESCENDING
from pymongo.errors import ConnectionFailure, ServerSelectionTimeoutError

from app.config import get_mongo_settings

logger = logging.getLogger("uvicorn.error")


def _sanitize_doc(doc: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    if doc is None:
        return None
    out = dict(doc)
    if "_id" in out:
        out["_id"] = str(out["_id"])
    return out


class _InMemoryStore:
    """Thread-safe in-memory fallback for MongoDB collections."""

    def __init__(self) -> None:
        self._collections: dict[str, dict[str, dict[str, Any]]] = {}
        self._lock = threading.RLock()

    def _col(self, name: str) -> dict[str, dict[str, Any]]:
        with self._lock:
            return self._collections.setdefault(name, {})

    def insert_one(self, collection: str, document: dict[str, Any]) -> str:
        doc = dict(document)
        doc_id = str(doc.get("_id") or doc.get("id") or __import__("uuid").uuid4().hex)
        doc["_id"] = doc_id
        with self._lock:
            self._col(collection)[doc_id] = doc
        return doc_id

    def find_one(self, collection: str, query: dict[str, Any]) -> Optional[dict[str, Any]]:
        with self._lock:
            docs = self._col(collection)
            for doc in docs.values():
                if all(doc.get(k) == v for k, v in query.items()):
                    return dict(doc)
        return None

    def find_many(
        self,
        collection: str,
        query: dict[str, Any],
        sort: Optional[list[tuple[str, int]]] = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        with self._lock:
            docs = [dict(d) for d in self._col(collection).values() if all(d.get(k) == v for k, v in query.items())]
        if sort:
            for field, direction in reversed(sort):
                docs.sort(key=lambda d: d.get(field, ""), reverse=(direction == DESCENDING))
        return docs[:limit]

    def update_one(self, collection: str, query: dict[str, Any], update: dict[str, Any]) -> bool:
        with self._lock:
            docs = self._col(collection)
            for doc in docs.values():
                if all(doc.get(k) == v for k, v in query.items()):
                    doc.update(update.get("$set", {}))
                    return True
        return False

    def replace_one(
        self,
        collection: str,
        query: dict[str, Any],
        replacement: dict[str, Any],
        upsert: bool = False,
    ) -> bool:
        with self._lock:
            docs = self._col(collection)
            for doc_id, doc in docs.items():
                if all(doc.get(k) == v for k, v in query.items()):
                    docs[doc_id] = dict(replacement)
                    docs[doc_id]["_id"] = doc_id
                    return True
        if upsert:
            self.insert_one(collection, replacement)
            return True
        return False

    def count_documents(self, collection: str, query: dict[str, Any]) -> int:
        with self._lock:
            return sum(1 for d in self._col(collection).values() if all(d.get(k) == v for k, v in query.items()))


class MongoStore:
    """Persistent database layer backed by MongoDB with in-memory fallback.

    Collections:
      stations        -> station config + mutable live state
      recommendations -> dispatch recommendation history (insert-only)
      trips           -> completed trip records (feedback loop for forecasts)
      driver_status   -> driver current station / status
      rider_signals   -> rider destination signals at exit gates
      events          -> raw event log (camera frames, actions, accepts)
    """

    def __init__(self) -> None:
        settings = get_mongo_settings()
        self.uri = settings.uri
        self.db_name = settings.db
        self._client: Optional[MongoClient] = None
        self._db: Any = None
        self.available = False
        self._fallback = _InMemoryStore()
        self._connect()

    def _connect(self) -> None:
        if not self.uri or self.uri.lower() == "none":
            logger.info("[FeederPulse] MongoDB disabled — using in-memory fallback")
            self.available = False
            return
        try:
            self._client = MongoClient(
                self.uri,
                serverSelectionTimeoutMS=1500,
                connectTimeoutMS=1500,
                socketTimeoutMS=1500,
            )
            self._client.admin.command("ping")
            self._db = self._client[self.db_name]
            self._ensure_indexes()
            self.available = True
            logger.info("[FeederPulse] MongoDB connected (%s, db=%s)", self.uri, self.db_name)
        except (ConnectionFailure, ServerSelectionTimeoutError) as exc:
            logger.warning(
                "[FeederPulse] MongoDB unavailable (%s): %s — using in-memory fallback",
                self.uri,
                exc,
            )
            self.available = False
            self._client = None
            self._db = None
        except Exception as exc:
            logger.warning("[FeederPulse] MongoDB init failed: %s — using in-memory fallback", exc)
            self.available = False
            self._client = None
            self._db = None

    def _ensure_indexes(self) -> None:
        if self._db is None:
            return
        try:
            self._db["stations"].create_index("id", unique=True)
            self._db["recommendations"].create_index("id", unique=True)
            self._db["recommendations"].create_index("station_id")
            self._db["recommendations"].create_index("created_at")
            self._db["trips"].create_index("station_id")
            self._db["trips"].create_index("completed_at")
            self._db["driver_status"].create_index("station_id")
            self._db["rider_signals"].create_index("station_id")
            self._db["events"].create_index("ts")
        except Exception as exc:
            logger.warning("[FeederPulse] MongoDB index creation skipped: %s", exc)

    # ------------------------------------------------------------------ helpers
    def _col(self, name: str) -> Any:
        if self._db is not None:
            return self._db[name]
        return self._fallback

    def _now(self) -> str:
        return datetime.now(timezone.utc).isoformat()

    # ------------------------------------------------------------------ stations
    def upsert_station(self, station_id: str, data: dict[str, Any]) -> None:
        data = dict(data)
        data["id"] = station_id
        data["updated_at"] = self._now()
        if self._db is not None and self.available:
            try:
                self._col("stations").replace_one({"id": station_id}, data, upsert=True)
                return
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB upsert_station failed: %s", exc)
                self.available = False
        self._fallback.replace_one("stations", {"id": station_id}, data, upsert=True)

    def get_station(self, station_id: str) -> Optional[dict[str, Any]]:
        if self._db is not None and self.available:
            try:
                return _sanitize_doc(self._col("stations").find_one({"id": station_id}))
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB get_station failed: %s", exc)
                self.available = False
        return _sanitize_doc(self._fallback.find_one("stations", {"id": station_id}))

    def get_all_stations(self) -> list[dict[str, Any]]:
        if self._db is not None and self.available:
            try:
                return [_sanitize_doc(d) for d in self._col("stations").find({}) if d is not None]
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB get_all_stations failed: %s", exc)
                self.available = False
        return [_sanitize_doc(d) for d in self._fallback.find_many("stations", {}) if d is not None]

    # ------------------------------------------------------------------ recommendations
    def insert_recommendation(self, data: dict[str, Any]) -> str:
        data = dict(data)
        data["created_at"] = data.get("created_at") or self._now()
        if self._db is not None and self.available:
            try:
                res = self._col("recommendations").insert_one(data)
                return str(res.inserted_id)
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB insert_recommendation failed: %s", exc)
                self.available = False
        return self._fallback.insert_one("recommendations", data)

    def get_recommendation(self, rec_id: str) -> Optional[dict[str, Any]]:
        if self._db is not None and self.available:
            try:
                return _sanitize_doc(self._col("recommendations").find_one({"id": rec_id}))
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB get_recommendation failed: %s", exc)
                self.available = False
        return _sanitize_doc(self._fallback.find_one("recommendations", {"id": rec_id}))

    def get_recommendations_by_station(self, station_id: str, limit: int = 50) -> list[dict[str, Any]]:
        if self._db is not None and self.available:
            try:
                return [
                    _sanitize_doc(d)
                    for d in self._col("recommendations")
                    .find({"station_id": station_id})
                    .sort("created_at", DESCENDING)
                    .limit(limit)
                    if d is not None
                ]
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB get_recommendations_by_station failed: %s", exc)
                self.available = False
        return [
            _sanitize_doc(d)
            for d in self._fallback.find_many(
                "recommendations", {"station_id": station_id}, sort=[("created_at", DESCENDING)], limit=limit
            )
            if d is not None
        ]

    def update_recommendation_status(self, rec_id: str, status: str) -> bool:
        if self._db is not None and self.available:
            try:
                res = self._col("recommendations").update_one({"id": rec_id}, {"$set": {"status": status}})
                return res.modified_count > 0
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB update_recommendation_status failed: %s", exc)
                self.available = False
        return self._fallback.update_one("recommendations", {"id": rec_id}, {"$set": {"status": status}})

    # ------------------------------------------------------------------ trips (feedback loop)
    def insert_trip(self, data: dict[str, Any]) -> str:
        data = dict(data)
        data["completed_at"] = self._now()
        if self._db is not None and self.available:
            try:
                res = self._col("trips").insert_one(data)
                return str(res.inserted_id)
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB insert_trip failed: %s", exc)
                self.available = False
        return self._fallback.insert_one("trips", data)

    def get_recent_trips(self, station_id: Optional[str] = None, limit: int = 100) -> list[dict[str, Any]]:
        query: dict[str, Any] = {}
        if station_id:
            query["station_id"] = station_id
        if self._db is not None and self.available:
            try:
                return list(self._col("trips").find(query).sort("completed_at", DESCENDING).limit(limit))
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB get_recent_trips failed: %s", exc)
                self.available = False
        return self._fallback.find_many("trips", query, sort=[("completed_at", DESCENDING)], limit=limit)

    # ------------------------------------------------------------------ driver status
    def upsert_driver_status(self, station_id: str, data: dict[str, Any]) -> None:
        data = dict(data)
        data["station_id"] = station_id
        data["updated_at"] = self._now()
        if self._db is not None and self.available:
            try:
                self._col("driver_status").replace_one({"station_id": station_id}, data, upsert=True)
                return
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB upsert_driver_status failed: %s", exc)
                self.available = False
        self._fallback.replace_one("driver_status", {"station_id": station_id}, data, upsert=True)

    def get_driver_status(self, station_id: str) -> Optional[dict[str, Any]]:
        if self._db is not None and self.available:
            try:
                return _sanitize_doc(self._col("driver_status").find_one({"station_id": station_id}))
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB get_driver_status failed: %s", exc)
                self.available = False
        return _sanitize_doc(self._fallback.find_one("driver_status", {"station_id": station_id}))

    # ------------------------------------------------------------------ rider signals
    def insert_rider_signal(self, data: dict[str, Any]) -> str:
        data = dict(data)
        data["created_at"] = self._now()
        if self._db is not None and self.available:
            try:
                res = self._col("rider_signals").insert_one(data)
                return str(res.inserted_id)
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB insert_rider_signal failed: %s", exc)
                self.available = False
        return self._fallback.insert_one("rider_signals", data)

    def get_rider_signals(self, station_id: str, limit: int = 100) -> list[dict[str, Any]]:
        if self._db is not None and self.available:
            try:
                return list(
                    self._col("rider_signals").find({"station_id": station_id}).sort("created_at", DESCENDING).limit(limit)
                )
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB get_rider_signals failed: %s", exc)
                self.available = False
        return self._fallback.find_many("rider_signals", {"station_id": station_id}, sort=[("created_at", DESCENDING)], limit=limit)

    # ------------------------------------------------------------------ events log
    def log_event(self, event_type: str, payload: dict[str, Any]) -> str:
        data = {"type": event_type, "payload": payload, "ts": self._now()}
        if self._db is not None and self.available:
            try:
                res = self._col("events").insert_one(data)
                return str(res.inserted_id)
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB log_event failed: %s", exc)
                self.available = False
        return self._fallback.insert_one("events", data)

    def get_recent_events(self, limit: int = 200) -> list[dict[str, Any]]:
        if self._db is not None and self.available:
            try:
                return [
                    _sanitize_doc(d)
                    for d in self._col("events").find({}).sort("ts", DESCENDING).limit(limit)
                    if d is not None
                ]
            except Exception as exc:
                logger.warning("[FeederPulse] MongoDB get_recent_events failed: %s", exc)
                self.available = False
        return [
            _sanitize_doc(d)
            for d in self._fallback.find_many("events", {}, sort=[("ts", DESCENDING)], limit=limit)
            if d is not None
        ]


mongo_store = MongoStore()
