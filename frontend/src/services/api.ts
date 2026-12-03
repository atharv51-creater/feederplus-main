import { SEEDED_RECOMMENDATIONS, SEEDED_STATIONS } from "../data/puneMetroData";
import type {
  AnalyzeFrameResponse,
  DispatchRecommendation,
  DriverLang,
  StationState,
  TransitSnapshot,
} from "../types/transit";

const API_BASE = "";

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 3500
): Promise<Response> {
  const controller = new AbortController();
  const id = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(id);
  }
}

export async function fetchTransitState(): Promise<{
  snapshot: TransitSnapshot;
  backendOnline: boolean;
}> {
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/state`, {}, 2500);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as TransitSnapshot;
    return { snapshot: data, backendOnline: true };
  } catch {
    return {
      snapshot: {
        stations: structuredClone(SEEDED_STATIONS),
        recommendations: structuredClone(SEEDED_RECOMMENDATIONS),
        active_driver_station_id: "balewadi",
        active_driver_dispatch: null,
        last_sync_at: new Date().toISOString(),
      },
      backendOnline: false,
    };
  }
}

export function buildLocalFallbackAnalysis(
  station: StationState,
  simulate: boolean
): AnalyzeFrameResponse {
  const isHinjawadi = station.id === "hinjawadi-phase-2";
  const isSwargate = station.id === "swargate";
  const isRamwadi = station.id === "ramwadi";
  const count = isHinjawadi
    ? 225
    : isSwargate
    ? 185
    : isRamwadi
    ? 160
    : station.baseline_exits + 54;
  const topCorridor =
    Object.entries(station.destination_splits).sort((a, b) => b[1] - a[1])[0]?.[0] ??
    station.auto_pool.corridor;

  const rec: DispatchRecommendation = {
    id: `rec-${station.id}-${Date.now().toString(36)}`,
    station_id: station.id,
    station_name: station.name,
    line_id: station.line_id,
    severity: "high",
    title: isHinjawadi
      ? "Dispatch 1 extra feeder (PMPML E-12)"
      : isRamwadi
      ? "Dispatch 1 extra feeder (Kharadi IT Park Shuttle)"
      : `Hold ${station.feeder_bus.route} for 3 min`,
    rationale: isHinjawadi
      ? "225 riders arriving in 4 min; PMPML E-12 capacity exceeded by 74 riders under light rain."
      : `${count} exiting riders projected in ${station.next_train_eta_min} min; syncing ${station.feeder_bus.route} prevents transfer gap.`,
    action_type: isHinjawadi || isRamwadi ? "dispatch_extra_feeder" : "hold_bus",
    bus_route: station.feeder_bus.route,
    hold_minutes: 3,
    extra_autos: isHinjawadi ? 4 : 3,
    synced_badge_text: `Synced · ${station.feeder_bus.route} active`,
    estimated_exits: count,
    next_train_eta_min: station.next_train_eta_min,
    context_tags: isHinjawadi
      ? ["Light rain", "IT Park shift change", "Coach 3–4 full"]
      : isSwargate
      ? ["South Pune interchange", "Katraj · Bibwewadi rush"]
      : isRamwadi
      ? ["East IT corridor surge", "Viman Nagar · Kharadi"]
      : ["Peak office rush", "Platform concourse surge"],
    status: "pending",
    source: simulate ? "simulated" : "gemini_vision",
    driver_alerts: {
      en: `${station.short_name} Exit · High demand in ${station.next_train_eta_min} min · Shared rides to ${topCorridor}`,
      hi: `${station.short_name} एग्ज़िट · ${station.next_train_eta_min} मिनट में तेज़ भीड़ · ${topCorridor} के लिए शेयर ऑटो`,
      mr: `${station.short_name} गेट · ${station.next_train_eta_min} मिनिटांत जास्त गर्दी · ${topCorridor} कडे शेअर रिक्षा`,
    },
    created_at: new Date().toISOString(),
  };

  return {
    station_id: station.id,
    perception: {
      estimated_exit_count: count,
      density_level: "high",
      context_tags: rec.context_tags,
      weather_or_condition: isHinjawadi
        ? "Light rain · 18:05 IT shift exit"
        : "Evening office peak · Clear visibility",
      confidence: 0.94,
      visual_summary: isHinjawadi
        ? "High-density commuter wave queued at Hinjawadi Phase 2 concourse and north escalator."
        : `Dense exiting queue detected on ${station.short_name} arrival platform.`,
    },
    forecast: {
      window_minutes: 15,
      next_train_eta_min: station.next_train_eta_min,
      predicted_exiting_passengers: count,
      feeder_capacity_gap: isHinjawadi ? 74 : 46,
      surge_level: "high",
      top_corridors: Object.keys(station.destination_splits).slice(0, 3),
    },
    recommendation: rec,
    is_fallback: true,
    used_fallback: true,
    model_used: "local-demo-cache",
  };
}

export async function fetchTtsAudioApi(
  text: string,
  lang: DriverLang
): Promise<Blob | null> {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/api/tts`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, lang }),
      },
      15000
    );
    if (!res.ok) return null;
    const blob = await res.blob();
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

export async function analyzeFrameApi(params: {
  station: StationState;
  file?: File;
  simulate?: boolean;
}): Promise<{ result: AnalyzeFrameResponse; backendOnline: boolean }> {
  const form = new FormData();
  form.append("station_id", params.station.id);
  form.append("simulate", String(Boolean(params.simulate)));
  form.append(
    "scenario",
    params.station.id === "hinjawadi-phase-2" ? "hinjawadi_surge" : "office_rush"
  );
  if (params.file) {
    form.append("image", params.file);
  }

  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/api/analyze-frame`,
      { method: "POST", body: form },
      35000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as AnalyzeFrameResponse;
    return { result: data, backendOnline: true };
  } catch {
    return {
      result: buildLocalFallbackAnalysis(params.station, Boolean(params.simulate)),
      backendOnline: false,
    };
  }
}

export async function sendDispatchActionApi(
  stationId: string,
  recommendationId: string,
  decision: "accept" | "dismiss"
): Promise<{ state?: TransitSnapshot; backendOnline: boolean }> {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/api/dispatch/${encodeURIComponent(stationId)}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recommendation_id: recommendationId, decision }),
      },
      3000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { state: data.state as TransitSnapshot, backendOnline: true };
  } catch {
    return { backendOnline: false };
  }
}

export async function sendDriverAcceptApi(
  stationId: string,
  etaMinutes = 8,
  corridor?: string
): Promise<{ state?: TransitSnapshot; backendOnline: boolean }> {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/api/driver/accept`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          station_id: stationId,
          driver_id: "MH12-AU-4821",
          eta_minutes: etaMinutes,
          corridor,
        }),
      },
      3000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { state: data.state as TransitSnapshot, backendOnline: true };
  } catch {
    return { backendOnline: false };
  }
}

export async function sendRiderDestinationApi(
  stationId: string,
  destination: string
): Promise<{ state?: TransitSnapshot; backendOnline: boolean }> {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/api/rider/destination`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ station_id: stationId, destination }),
      },
      3000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { state: data.state as TransitSnapshot, backendOnline: true };
  } catch {
    return { backendOnline: false };
  }
}

export async function sendRiderJoinPoolApi(
  stationId: string,
  destination?: string,
  leave = false
): Promise<{ state?: TransitSnapshot; backendOnline: boolean }> {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/api/rider/join-pool`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ station_id: stationId, destination, leave }),
      },
      3000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { state: data.state as TransitSnapshot, backendOnline: true };
  } catch {
    return { backendOnline: false };
  }
}

export async function sendDriverCompleteApi(
  stationId: string
): Promise<{ state?: TransitSnapshot; backendOnline: boolean }> {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/api/driver/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ station_id: stationId }),
      },
      3000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { state: data.state as TransitSnapshot, backendOnline: true };
  } catch {
    return { backendOnline: false };
  }
}

export interface ChatMessageItem {
  role: "user" | "assistant";
  content: string;
  suggestedStationId?: string | null;
}

export interface ChatApiResponse {
  reply: string;
  suggested_station_id?: string | null;
  is_fallback: boolean;
  model_used: string;
}

function buildLocalChatFallback(
  message: string,
  stations: StationState[],
  activeStationId: string
): ChatApiResponse {
  const q = message.toLowerCase();
  const active = stations.find((s) => s.id === activeStationId) ?? stations[0];
  const high = [...stations]
    .filter((s) => s.surge_level === "high")
    .sort((a, b) => b.baseline_exits - a.baseline_exits);

  if (q.includes("worst") || q.includes("surge") || q.includes("high") || q.includes("crowd")) {
    const top = high[0] ?? active;
    const bullets = high
      .slice(0, 3)
      .map((s) => `• ${s.short_name} (${s.line_name}): ${s.baseline_exits} exits · Train in ${s.next_train_eta_min} min`)
      .join("\n");
    return {
      reply: `**Top Surge Stations**\n${bullets || `• ${top.short_name}: ${top.baseline_exits} exits`}\n→ **Action:** Hold ${top.feeder_bus.route} and stage shared autos to ${top.auto_pool.corridor}.`,
      suggested_station_id: top.id,
      is_fallback: true,
      model_used: "local-demo-cache",
    };
  }

  return {
    reply: `**${active.short_name} · ${active.line_name}**\n• Demand: ${active.surge_level} · ${active.baseline_exits} exits · Train in ${active.next_train_eta_min} min\n• Feeder Bus: ${active.feeder_bus.route} (${active.feeder_bus.held_for_train ? "Held" : "On schedule"})\n• Shared Auto: ₹${active.auto_pool.fare_inr} to ${active.auto_pool.corridor} (${active.auto_pool.seats_filled}/${active.auto_pool.seats_total} seats)\n→ **Action:** Keep ${active.feeder_bus.route} synced with incoming train.`,
    suggested_station_id: active.id,
    is_fallback: true,
    model_used: "local-demo-cache",
  };
}

export async function sendChatQueryApi(params: {
  message: string;
  stationId: string;
  lineFilter: string;
  history: { role: "user" | "assistant"; content: string }[];
  stations: StationState[];
}): Promise<{ response: ChatApiResponse; backendOnline: boolean }> {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/api/chat`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: params.message,
          station_id: params.stationId,
          line_filter: params.lineFilter,
          history: params.history,
        }),
      },
      7500
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as ChatApiResponse;
    return { response: data, backendOnline: true };
  } catch {
    return {
      response: buildLocalChatFallback(params.message, params.stations, params.stationId),
      backendOnline: false,
    };
  }
}

export async function resetDemoStateApi(): Promise<{
  state?: TransitSnapshot;
  backendOnline: boolean;
}> {
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/reset`, { method: "POST" }, 3000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { state: data.state as TransitSnapshot, backendOnline: true };
  } catch {
    return { backendOnline: false };
  }
}
