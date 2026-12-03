import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { SEEDED_RECOMMENDATIONS, SEEDED_STATIONS } from "../data/puneMetroData";
import {
  analyzeFrameApi,
  fetchTransitState,
  resetDemoStateApi,
  sendDispatchActionApi,
  sendDriverAcceptApi,
  sendDriverCompleteApi,
  sendRiderDestinationApi,
  sendRiderJoinPoolApi,
} from "../services/api";
import type {
  ActiveDriverDispatch,
  AnalyzeFrameResponse,
  DispatchRecommendation,
  LineId,
  StationState,
  TransitSnapshot,
} from "../types/transit";

interface TransitContextValue {
  stations: StationState[];
  recommendations: DispatchRecommendation[];
  activeStationId: string;
  setActiveStationId: (stationId: string) => void;
  activeLineFilter: LineId | "all";
  selectLineFilter: (line: LineId | "all") => void;
  activeStation: StationState;
  activeDriverStationId: string;
  activeDriverDispatch: ActiveDriverDispatch | null;
  latestAnalysis: AnalyzeFrameResponse | null;
  isAnalyzing: boolean;
  isResetting: boolean;
  backendOnline: boolean;
  lastSyncAt: string;
  runFrameAnalysis: (stationId: string, file?: File, simulate?: boolean) => Promise<AnalyzeFrameResponse>;
  handleDispatchDecision: (
    stationId: string,
    recommendationId: string,
    decision: "accept" | "dismiss"
  ) => Promise<void>;
  acceptDriverPickup: (stationId: string, etaMinutes?: number, corridor?: string) => Promise<void>;
  completeDriverTrip: (stationId: string) => Promise<void>;
  signalRiderDestination: (stationId: string, destination: string) => Promise<void>;
  joinAutoPool: (stationId: string, destination?: string, leave?: boolean) => Promise<void>;
  resetDemo: () => Promise<void>;
}

const TransitContext = createContext<TransitContextValue | null>(null);

function normalizeSplits(splits: Record<string, number>, chosen: string): Record<string, number> {
  const next = { ...splits };
  next[chosen] = (next[chosen] ?? 10) + 12;
  const total = Object.values(next).reduce((acc, v) => acc + v, 0);
  const keys = Object.keys(next);
  const out: Record<string, number> = {};
  let running = 0;
  keys.forEach((k, idx) => {
    if (idx === keys.length - 1) {
      out[k] = Math.max(1, 100 - running);
    } else {
      const val = Math.max(1, Math.round((next[k] / total) * 100));
      out[k] = val;
      running += val;
    }
  });
  return out;
}

export const TransitProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [stations, setStations] = useState<StationState[]>(() => structuredClone(SEEDED_STATIONS));
  const [recommendations, setRecommendations] = useState<DispatchRecommendation[]>(() =>
    structuredClone(SEEDED_RECOMMENDATIONS)
  );
  const [activeStationId, setActiveStationId] = useState<string>("balewadi");
  const [activeLineFilter, setActiveLineFilter] = useState<LineId | "all">("pink");
  const [activeDriverStationId, setActiveDriverStationId] = useState<string>("balewadi");
  const [activeDriverDispatch, setActiveDriverDispatch] = useState<ActiveDriverDispatch | null>(null);
  const [latestAnalysis, setLatestAnalysis] = useState<AnalyzeFrameResponse | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [backendOnline, setBackendOnline] = useState(true);
  const [lastSyncAt, setLastSyncAt] = useState<string>(() => new Date().toISOString());

  const applySnapshot = useCallback((snap: TransitSnapshot) => {
    setStations(snap.stations);
    setRecommendations(snap.recommendations);
    setActiveDriverStationId(snap.active_driver_station_id);
    setActiveDriverDispatch(snap.active_driver_dispatch);
    setLastSyncAt(snap.last_sync_at);
  }, []);

  useEffect(() => {
    let mounted = true;
    const sync = async () => {
      const { snapshot, backendOnline: online } = await fetchTransitState();
      if (!mounted) return;
      setBackendOnline(online);
      if (online) {
        applySnapshot(snapshot);
      }
    };
    sync();
    const timer = window.setInterval(sync, 10000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [applySnapshot]);

  const activeStation = useMemo(() => {
    return stations.find((s) => s.id === activeStationId) ?? stations[0];
  }, [stations, activeStationId]);

  const selectLineFilter = useCallback(
    (line: LineId | "all") => {
      setActiveLineFilter(line);
      if (line === "all") return;
      const current = stations.find((s) => s.id === activeStationId);
      if (current?.line_id === line) return;
      const lineRec = recommendations.find(
        (r) => r.line_id === line && r.status !== "dismissed"
      );
      const fallbackStation = stations.find((s) => s.line_id === line);
      const nextStationId = lineRec?.station_id ?? fallbackStation?.id;
      if (nextStationId) {
        setActiveStationId(nextStationId);
      }
    },
    [stations, recommendations, activeStationId]
  );

  const runFrameAnalysis = useCallback(
    async (stationId: string, file?: File, simulate = false) => {
      setIsAnalyzing(true);
      const target = stations.find((s) => s.id === stationId) ?? stations[0];
      try {
        const { result, backendOnline: online } = await analyzeFrameApi({
          station: target,
          file,
          simulate,
        });
        setBackendOnline(online);
        setLatestAnalysis(result);
        setActiveStationId(stationId);
        setActiveLineFilter(result.recommendation.line_id);
        setActiveDriverStationId(stationId);

        const nextStations = stations.map((s) =>
          s.id === stationId
            ? {
                ...s,
                surge_level: result.forecast.surge_level,
                baseline_exits: result.forecast.predicted_exiting_passengers,
              }
            : s
        );
        const nextRecs = [
          result.recommendation,
          ...recommendations.filter(
            (r) =>
              r.id !== result.recommendation.id &&
              !(r.station_id === stationId && r.status === "pending")
          ),
        ];
        const now = new Date().toISOString();
        setStations(nextStations);
        setRecommendations(nextRecs);
        setLastSyncAt(now);

        return result;
      } finally {
        setIsAnalyzing(false);
      }
    },
    [stations, recommendations]
  );

  const handleDispatchDecision = useCallback(
    async (stationId: string, recommendationId: string, decision: "accept" | "dismiss") => {
      const targetRec = recommendations.find((r) => r.id === recommendationId);
      const targetStation = stations.find((s) => s.id === stationId);
      const now = new Date().toISOString();

      const nextRecs = recommendations.map((r) =>
        r.id === recommendationId
          ? { ...r, status: decision === "accept" ? ("accepted" as const) : ("dismissed" as const) }
          : r
      );

      let nextStations = stations;
      let nextDriverDispatch = activeDriverDispatch;
      let nextDriverStationId = activeDriverStationId;

      if (decision === "accept") {
        nextStations = stations.map((s) =>
          s.id === stationId
            ? {
                ...s,
                surge_level: "optimal",
                feeder_bus: {
                  ...s.feeder_bus,
                  held_for_train: true,
                  hold_minutes: targetRec?.hold_minutes ?? 3,
                },
              }
            : s
        );
        nextDriverStationId = stationId;
        nextDriverDispatch = {
          station_id: stationId,
          station_name: targetStation?.name ?? stationId,
          corridor: targetStation?.auto_pool.corridor ?? "Baner",
          eta_minutes: targetRec?.next_train_eta_min ?? targetStation?.next_train_eta_min ?? 8,
          driver_accepted: false,
          accepted_drivers: targetStation?.auto_pool.incoming_drivers ?? 1,
          recommendation_id: recommendationId,
        };
      }

      setRecommendations(nextRecs);
      setStations(nextStations);
      setActiveDriverStationId(nextDriverStationId);
      setActiveDriverDispatch(nextDriverDispatch);
      setLastSyncAt(now);

      const res = await sendDispatchActionApi(stationId, recommendationId, decision);
      setBackendOnline(res.backendOnline);
      if (res.state) {
        applySnapshot(res.state);
      }
    },
    [recommendations, stations, activeDriverDispatch, activeDriverStationId, applySnapshot]
  );

  const acceptDriverPickup = useCallback(
    async (stationId: string, etaMinutes = 8, corridor?: string) => {
      const now = new Date().toISOString();
      const targetStation = stations.find((s) => s.id === stationId);
      const nextCount = (targetStation?.auto_pool.incoming_drivers ?? 0) + 1;
      const nextCorridor = corridor ?? targetStation?.auto_pool.corridor ?? "Baner";

      const nextStations = stations.map((s) =>
        s.id === stationId
          ? {
              ...s,
              auto_pool: {
                ...s.auto_pool,
                incoming_drivers: nextCount,
                corridor: nextCorridor,
              },
            }
          : s
      );
      const nextDispatch: ActiveDriverDispatch = {
        station_id: stationId,
        station_name: targetStation?.name ?? stationId,
        corridor: nextCorridor,
        eta_minutes: etaMinutes,
        driver_id: "MH12-AU-4821",
        driver_accepted: true,
        accepted_drivers: nextCount,
        accepted_at: now,
      };

      setStations(nextStations);
      setActiveDriverStationId(stationId);
      setActiveDriverDispatch(nextDispatch);
      setLastSyncAt(now);

      const res = await sendDriverAcceptApi(stationId, etaMinutes, nextCorridor);
      setBackendOnline(res.backendOnline);
      if (res.state) {
        applySnapshot(res.state);
      }
    },
    [stations, applySnapshot]
  );

  const completeDriverTrip = useCallback(
    async (stationId: string) => {
      const now = new Date().toISOString();
      const nextStations = stations.map((s) =>
        s.id === stationId
          ? {
              ...s,
              auto_pool: {
                ...s.auto_pool,
                incoming_drivers: Math.max(1, s.auto_pool.incoming_drivers - 1),
              },
            }
          : s
      );
      setStations(nextStations);
      if (activeDriverDispatch?.station_id === stationId) {
        setActiveDriverDispatch(null);
      }
      setLastSyncAt(now);

      const res = await sendDriverCompleteApi(stationId);
      setBackendOnline(res.backendOnline);
      if (res.state) {
        applySnapshot(res.state);
      }
    },
    [stations, activeDriverDispatch, applySnapshot]
  );

  const signalRiderDestination = useCallback(
    async (stationId: string, destination: string) => {
      const now = new Date().toISOString();
      const nextStations = stations.map((s) =>
        s.id === stationId
          ? {
              ...s,
              destination_splits: normalizeSplits(s.destination_splits, destination),
              auto_pool: {
                ...s.auto_pool,
                corridor: destination,
              },
            }
          : s
      );
      setStations(nextStations);
      setLastSyncAt(now);

      const res = await sendRiderDestinationApi(stationId, destination);
      setBackendOnline(res.backendOnline);
      if (res.state) {
        applySnapshot(res.state);
      }
    },
    [stations, recommendations, activeDriverStationId, activeDriverDispatch, applySnapshot]
  );

  const joinAutoPool = useCallback(
    async (stationId: string, destination?: string, leave = false) => {
      const now = new Date().toISOString();
      const nextStations = stations.map((s) => {
        if (s.id !== stationId) return s;
        const filled = leave
          ? Math.max(0, s.auto_pool.seats_filled - 1)
          : Math.min(s.auto_pool.seats_total, s.auto_pool.seats_filled + 1);
        return {
          ...s,
          auto_pool: {
            ...s.auto_pool,
            corridor: destination ?? s.auto_pool.corridor,
            seats_filled: filled,
          },
        };
      });
      setStations(nextStations);
      setLastSyncAt(now);

      const res = await sendRiderJoinPoolApi(stationId, destination, leave);
      setBackendOnline(res.backendOnline);
      if (res.state) {
        applySnapshot(res.state);
      }
    },
    [stations, applySnapshot]
  );

  const resetDemo = useCallback(async () => {
    setIsResetting(true);
    try {
      setStations(structuredClone(SEEDED_STATIONS));
      setRecommendations(structuredClone(SEEDED_RECOMMENDATIONS));
      setActiveStationId("balewadi");
      setActiveLineFilter("pink");
      setActiveDriverStationId("balewadi");
      setActiveDriverDispatch(null);
      setLatestAnalysis(null);
      setLastSyncAt(new Date().toISOString());

      const res = await resetDemoStateApi();
      setBackendOnline(res.backendOnline);
      if (res.state) {
        applySnapshot(res.state);
      }
    } finally {
      setIsResetting(false);
    }
  }, [applySnapshot]);

  const value: TransitContextValue = {
    stations,
    recommendations,
    activeStationId,
    setActiveStationId,
    activeLineFilter,
    selectLineFilter,
    activeStation,
    activeDriverStationId,
    activeDriverDispatch,
    latestAnalysis,
    isAnalyzing,
    isResetting,
    backendOnline,
    lastSyncAt,
    runFrameAnalysis,
    handleDispatchDecision,
    acceptDriverPickup,
    completeDriverTrip,
    signalRiderDestination,
    joinAutoPool,
    resetDemo,
  };

  return <TransitContext.Provider value={value}>{children}</TransitContext.Provider>;
};

export function useTransit(): TransitContextValue {
  const ctx = useContext(TransitContext);
  if (!ctx) throw new Error("useTransit must be used inside TransitProvider");
  return ctx;
}
