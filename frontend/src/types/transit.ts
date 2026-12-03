export type LineId = "pink" | "purple" | "aqua";
export type SeverityLevel = "high" | "moderate" | "optimal";
export type ActionStatus = "pending" | "accepted" | "dismissed";
export type DriverLang = "mr" | "hi" | "en";

export interface FeederBusInfo {
  route: string;
  corridor: string;
  eta_min: number;
  held_for_train: boolean;
  hold_minutes: number;
}

export interface AutoPoolInfo {
  corridor: string;
  fare_inr: number;
  seats_filled: number;
  seats_total: number;
  incoming_drivers: number;
}

export interface StationState {
  id: string;
  name: string;
  short_name: string;
  line_id: LineId;
  line_name: string;
  next_train_eta_min: number;
  headway_min: number;
  baseline_exits: number;
  surge_level: SeverityLevel;
  feeder_bus: FeederBusInfo;
  auto_pool: AutoPoolInfo;
  destination_splits: Record<string, number>;
}

export interface MultilingualAlert {
  en: string;
  hi: string;
  mr: string;
}

export interface DispatchRecommendation {
  id: string;
  station_id: string;
  station_name: string;
  line_id: LineId;
  severity: SeverityLevel;
  title: string;
  rationale: string;
  action_type: "hold_bus" | "dispatch_extra_feeder" | "stage_shared_autos";
  bus_route: string;
  hold_minutes?: number | null;
  extra_autos: number;
  synced_badge_text: string;
  estimated_exits: number;
  next_train_eta_min: number;
  context_tags: string[];
  status: ActionStatus;
  source: "gemini_vision" | "simulated" | "live_schedule";
  driver_alerts: MultilingualAlert;
  created_at: string;
}

export interface PerceptionResult {
  estimated_exit_count: number;
  density_level: SeverityLevel;
  context_tags: string[];
  weather_or_condition: string;
  confidence: number;
  visual_summary: string;
}

export interface ForecastWindow {
  window_minutes: number;
  next_train_eta_min: number;
  predicted_exiting_passengers: number;
  feeder_capacity_gap: number;
  surge_level: SeverityLevel;
  top_corridors: string[];
}

export interface AnalyzeFrameResponse {
  station_id: string;
  perception: PerceptionResult;
  forecast: ForecastWindow;
  recommendation: DispatchRecommendation;
  is_fallback: boolean;
  used_fallback: boolean;
  model_used: string;
}

export interface ActiveDriverDispatch {
  station_id: string;
  station_name: string;
  corridor: string;
  eta_minutes: number;
  driver_id?: string;
  driver_accepted: boolean;
  accepted_drivers: number;
  recommendation_id?: string;
  accepted_at?: string;
}

export interface TransitSnapshot {
  stations: StationState[];
  recommendations: DispatchRecommendation[];
  active_driver_station_id: string;
  active_driver_dispatch: ActiveDriverDispatch | null;
  last_sync_at: string;
}
