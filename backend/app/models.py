from __future__ import annotations

from typing import List, Literal, Optional
from pydantic import BaseModel, Field


SeverityLevel = Literal["high", "moderate", "optimal"]
ActionStatus = Literal["pending", "accepted", "dismissed"]
LineId = Literal["pink", "purple", "aqua"]


class PerceptionResult(BaseModel):
    estimated_exit_count: int = Field(..., ge=0)
    density_level: SeverityLevel
    context_tags: List[str] = Field(default_factory=list)
    weather_or_condition: str = "Clear evening peak"
    confidence: float = Field(0.92, ge=0.0, le=1.0)
    visual_summary: str


class ForecastWindow(BaseModel):
    window_minutes: int = 15
    next_train_eta_min: int
    predicted_exiting_passengers: int
    feeder_capacity_gap: int
    surge_level: SeverityLevel
    top_corridors: List[str]


class MultilingualAlert(BaseModel):
    en: str
    hi: str
    mr: str


class DispatchRecommendation(BaseModel):
    id: str
    station_id: str
    station_name: str
    line_id: LineId
    severity: SeverityLevel
    title: str
    rationale: str
    action_type: Literal["hold_bus", "dispatch_extra_feeder", "stage_shared_autos"]
    bus_route: str
    hold_minutes: Optional[int] = None
    extra_autos: int = 0
    synced_badge_text: str
    estimated_exits: int
    next_train_eta_min: int
    context_tags: List[str] = Field(default_factory=list)
    status: ActionStatus = "pending"
    source: Literal["gemini_vision", "simulated", "live_schedule"] = "live_schedule"
    driver_alerts: MultilingualAlert
    created_at: str


class DispatchActionRequest(BaseModel):
    recommendation_id: str
    decision: Optional[Literal["accept", "dismiss"]] = None
    action: Optional[Literal["accept", "dismiss"]] = None

    @property
    def resolved_decision(self) -> Literal["accept", "dismiss"]:
        return self.decision or self.action or "accept"


class DriverAcceptRequest(BaseModel):
    station_id: str
    driver_id: str = "MH12-AU-4821"
    eta_minutes: int = 8
    corridor: Optional[str] = None


class DriverCompleteRequest(BaseModel):
    station_id: str


class RiderDestinationRequest(BaseModel):
    station_id: str
    destination: str


class RiderJoinPoolRequest(BaseModel):
    station_id: str
    destination: Optional[str] = None
    leave: bool = False


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=600)
    lang: Literal["mr", "hi", "en"] = "mr"


class AnalyzeFrameResponse(BaseModel):
    station_id: str
    perception: PerceptionResult
    forecast: ForecastWindow
    recommendation: DispatchRecommendation
    is_fallback: bool = False
    used_fallback: bool = False
    model_used: str = "gemini-3.5-flash-lite"


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=1000)


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=600)
    station_id: Optional[str] = None
    line_filter: Optional[str] = None
    history: List[ChatMessage] = Field(default_factory=list)


class ChatResponse(BaseModel):
    reply: str
    suggested_station_id: Optional[str] = None
    is_fallback: bool = False
    model_used: str = "gemini-3.5-flash-lite"
