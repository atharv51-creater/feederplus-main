from __future__ import annotations

import json
import logging
import threading
from typing import Any, Callable, Optional

from kafka import KafkaConsumer, KafkaProducer
from kafka.errors import KafkaTimeoutError

from app.config import get_kafka_settings

logger = logging.getLogger("uvicorn.error")


class KafkaService:
    """Kafka event bus for fast access and retrieving of station/driver/rider events.

    Runs in no-op mode when no Kafka broker is reachable (hackathon demo-safe).
    """

    def __init__(self) -> None:
        settings = get_kafka_settings()
        self.bootstrap_servers = settings.bootstrap_servers
        self.topics = settings.topics
        self.consumer_group = settings.consumer_group
        self._producer: Optional[KafkaProducer] = None
        self._producer_attempted = False
        self._consumer: Optional[KafkaConsumer] = None
        self._consumer_thread: Optional[threading.Thread] = None
        self._stop = threading.Event()
        self._handlers: dict[str, list[Callable[[dict[str, Any]], None]]] = {}
        self.available = False

    # ------------------------------------------------------------------ producer
    def _ensure_producer(self) -> Optional[KafkaProducer]:
        if self._producer is not None:
            return self._producer
        if self._producer_attempted:
            return None
        self._producer_attempted = True
        if not self.bootstrap_servers or self.bootstrap_servers.lower() == "none":
            logger.info("[FeederPulse] Kafka disabled — running in no-op mode")
            self.available = False
            return None
        try:
            self._producer = KafkaProducer(
                bootstrap_servers=[self.bootstrap_servers],
                value_serializer=lambda v: json.dumps(v, default=str).encode("utf-8"),
                key_serializer=lambda k: k.encode("utf-8") if k else None,
                request_timeout_ms=1500,
                retries=0,
                max_block_ms=1500,
                bootstrap_timeout_ms=1500,
            )
            self.available = True
            logger.info("[FeederPulse] Kafka producer connected to %s", self.bootstrap_servers)
            return self._producer
        except KafkaTimeoutError as exc:
            logger.warning(
                "[FeederPulse] Kafka broker unavailable (%s): %s — running in no-op mode",
                self.bootstrap_servers,
                exc,
            )
            self.available = False
            return None
        except Exception as exc:
            logger.warning("[FeederPulse] Kafka producer init failed: %s — running in no-op mode", exc)
            self.available = False
            return None

    def publish(self, topic: str, key: Optional[str], value: dict[str, Any]) -> None:
        producer = self._ensure_producer()
        if producer is None:
            return
        try:
            producer.send(topic, key=key, value=value)
            producer.flush(timeout=1.5)
        except Exception as exc:
            logger.warning("[FeederPulse] Kafka publish failed to %s: %s", topic, exc)
            self.available = False

    # topic-specific helpers ---------------------------------------------------
    def publish_camera_frame(self, station_id: str, payload: dict[str, Any]) -> None:
        self.publish(self.topics["camera_frames"], station_id, payload)

    def publish_perception(self, station_id: str, payload: dict[str, Any]) -> None:
        self.publish(self.topics["perception"], station_id, payload)

    def publish_surge(self, station_id: str, payload: dict[str, Any]) -> None:
        self.publish(self.topics["surge"], station_id, payload)

    def publish_dispatch_recommendation(self, rec_id: str, payload: dict[str, Any]) -> None:
        self.publish(self.topics["dispatch_rec"], rec_id, payload)

    def publish_dispatch_action(self, rec_id: str, payload: dict[str, Any]) -> None:
        self.publish(self.topics["dispatch_action"], rec_id, payload)

    def publish_driver_accept(self, station_id: str, payload: dict[str, Any]) -> None:
        self.publish(self.topics["driver_accept"], station_id, payload)

    def publish_rider_destination(self, station_id: str, payload: dict[str, Any]) -> None:
        self.publish(self.topics["rider_destination"], station_id, payload)

    def publish_rider_join_pool(self, station_id: str, payload: dict[str, Any]) -> None:
        self.publish(self.topics["rider_join_pool"], station_id, payload)

    # ----------------------------------------------------------------- consumer
    def register_handler(self, topic: str, handler: Callable[[dict[str, Any]], None]) -> None:
        self._handlers.setdefault(topic, []).append(handler)

    def _run_consumer(self) -> None:
        if not self.bootstrap_servers or self.bootstrap_servers.lower() == "none":
            return
        try:
            consumer = KafkaConsumer(
                *self.topics.values(),
                bootstrap_servers=[self.bootstrap_servers],
                group_id=self.consumer_group,
                value_deserializer=lambda v: json.loads(v.decode("utf-8")) if v else {},
                key_deserializer=lambda k: k.decode("utf-8") if k else None,
                auto_offset_reset="latest",
                enable_auto_commit=True,
                consumer_timeout_ms=1000,
                request_timeout_ms=1500,
                bootstrap_timeout_ms=1500,
            )
            self._consumer = consumer
            logger.info("[FeederPulse] Kafka consumer started (group=%s)", self.consumer_group)
        except KafkaTimeoutError as exc:
            logger.warning("[FeederPulse] Kafka consumer broker unavailable: %s — no-op mode", exc)
            return
        except Exception as exc:
            logger.warning("[FeederPulse] Kafka consumer init failed: %s — no-op mode", exc)
            return

        while not self._stop.is_set():
            try:
                records = consumer.poll(timeout_ms=500)
            except Exception as exc:
                logger.warning("[FeederPulse] Kafka consumer poll error: %s", exc)
                continue
            for _topic_partition, messages in records.items():
                topic = _topic_partition.topic
                for msg in messages:
                    handlers = self._handlers.get(topic, [])
                    value = msg.value if isinstance(msg.value, dict) else {}
                    for handler in handlers:
                        try:
                            handler(value)
                        except Exception as exc:
                            logger.warning("[FeederPulse] Kafka handler error for %s: %s", topic, exc)
        try:
            consumer.close()
        except Exception:
            pass

    def start_consumer(self) -> None:
        if self._consumer_thread is not None and self._consumer_thread.is_alive():
            return
        self._stop.clear()
        self._consumer_thread = threading.Thread(target=self._run_consumer, daemon=True, name="feederpulse-kafka-consumer")
        self._consumer_thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._consumer_thread and self._consumer_thread.is_alive():
            self._consumer_thread.join(timeout=1.5)
        if self._producer is not None:
            try:
                self._producer.flush(timeout=1.5)
                self._producer.close(timeout=1.5)
            except Exception:
                pass


kafka_service = KafkaService()
