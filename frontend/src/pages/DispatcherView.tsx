import React, { useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Camera,
  Zap,
  QrCode,
  CheckCircle2,
  X,
  Loader2,
} from "lucide-react";
import { MetroMap } from "../components/MetroMap";
import { QrModal } from "../components/QrModal";
import { useTransit } from "../context/TransitContext";
import { METRO_LINES } from "../data/puneMetroData";
import type { DispatchRecommendation, SeverityLevel } from "../types/transit";

const MATERIAL_EASE: [number, number, number, number] = [0.2, 0, 0, 1];

const SEVERITY_BADGE: Record<
  SeverityLevel,
  { bg: string; text: string; label: string }
> = {
  high: { bg: "bg-[#FCE8E6]", text: "text-[#C5221F]", label: "High Surge" },
  moderate: { bg: "bg-[#FEF7E0]", text: "text-[#B06000]", label: "Moderate" },
  optimal: { bg: "bg-[#E6F4EA]", text: "text-[#137333]", label: "Optimal" },
};

export const DispatcherView: React.FC = () => {
  const {
    stations,
    recommendations,
    activeStationId,
    setActiveStationId,
    activeLineFilter,
    selectLineFilter,
    activeStation,
    latestAnalysis,
    isAnalyzing,
    runFrameAnalysis,
    handleDispatchDecision,
  } = useTransit();

  const [qrOpen, setQrOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (activeLineFilter !== "all" && activeStation.line_id !== activeLineFilter) {
      selectLineFilter(activeStation.line_id);
    }
  }, [activeStation.line_id, activeLineFilter, selectLineFilter]);

  const visibleRecommendations = useMemo(() => {
    return recommendations
      .filter((r) => r.status !== "dismissed")
      .filter((r) => activeLineFilter === "all" || r.line_id === activeLineFilter)
      .sort((a, b) => Number(b.station_id === activeStationId) - Number(a.station_id === activeStationId));
  }, [recommendations, activeLineFilter, activeStationId]);

  const sortedSplits = useMemo(() => {
    return Object.entries(activeStation.destination_splits).sort((a, b) => b[1] - a[1]);
  }, [activeStation]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await runFrameAnalysis(activeStationId, file, false);
    e.target.value = "";
  };

  const handleSimulateSurge = async () => {
    const surgeTarget =
      activeLineFilter === "pink"
        ? "hinjawadi-phase-2"
        : activeLineFilter === "purple"
        ? "swargate"
        : activeLineFilter === "aqua"
        ? "ramwadi"
        : activeStationId;
    await runFrameAnalysis(surgeTarget, undefined, true);
  };

  const hasSelectedStationCard = visibleRecommendations.some(
    (r) => r.station_id === activeStationId
  );

  return (
    <div className="flex flex-col lg:flex-row min-h-[calc(100vh-56px)] bg-[#F8F9FA]">
      {/* Left 65%: Clean Interactive Map */}
      <section className="w-full lg:w-[65%] border-b lg:border-b-0 lg:border-r border-[#E0E3E7]">
        <MetroMap
          stations={stations}
          activeStationId={activeStationId}
          lineFilter={activeLineFilter}
          onSelectLine={selectLineFilter}
          onSelectStation={(stationId, lineId) => {
            if (lineId && activeLineFilter !== lineId) {
              selectLineFilter(lineId);
            }
            setActiveStationId(stationId);
          }}
        />
      </section>

      {/* Right 35%: Spacious Live Action Rail */}
      <aside className="w-full lg:w-[35%] flex flex-col bg-[#F8F9FA] lg:h-[calc(100vh-56px)]">
        {/* Clean Header + 2-Button Top Bar + QR Icon */}
        <div className="bg-white border-b border-[#E0E3E7] p-5 space-y-5 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-[20px] font-semibold tracking-tight text-[#202124]">
                  Live Action Rail
                </h1>
                {activeLineFilter !== "all" ? (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${METRO_LINES[activeLineFilter].pillBg} ${METRO_LINES[activeLineFilter].pillText}`}
                  >
                    {METRO_LINES[activeLineFilter].name}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-[#F1F3F4] text-[11px] font-medium text-[#5F6368]">
                    All Lines
                  </span>
                )}
              </div>
              <p className="text-[13px] text-[#5F6368] mt-0.5 truncate">
                {activeStation.name} · Next train in{" "}
                <span className="tabular-nums font-medium text-[#202124]">
                  {activeStation.next_train_eta_min} min
                </span>
              </p>
            </div>

            <button
              type="button"
              onClick={() => setQrOpen(true)}
              aria-label="Show Station QR"
              title="Show Station QR"
              className="w-10 h-10 rounded-lg border border-[#E0E3E7] bg-white text-[#1A73E8] hover:bg-[#F8F9FA] flex items-center justify-center shrink-0 transition-colors"
            >
              <QrCode className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 h-10 px-3 rounded-lg bg-[#1A73E8] text-white text-[13px] font-medium hover:bg-[#1557B0] disabled:opacity-60 transition-colors duration-200 whitespace-nowrap"
            >
              {isAnalyzing ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Camera className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">
                {isAnalyzing ? "Analyzing crowd with Gemini..." : "Scan Coach"}
              </span>
            </button>

            <button
              type="button"
              disabled={isAnalyzing}
              onClick={handleSimulateSurge}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-[#E0E3E7] bg-white text-[#202124] text-[13px] font-medium hover:bg-[#F8F9FA] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <Zap className="w-4 h-4 text-[#E37400] shrink-0" />
              <span>Simulate Surge</span>
            </button>
          </div>
        </div>

        {/* Scrollable Rail Body */}
        <div className="flex-1 overflow-y-auto rail-scroll p-5 pb-24 space-y-5">
          {/* Selected Station Live Summary (when selected station has no active surge card yet) */}
          {!hasSelectedStationCard && (
            <div className="bg-white rounded-xl border border-[#1A73E8]/50 ring-2 ring-[#1A73E8]/10 p-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#5F6368] truncate">
                  {activeStation.name}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#E6F4EA] text-[#137333] text-[11px] font-medium shrink-0">
                  On Schedule
                </span>
              </div>
              <p className="text-[13px] text-[#5F6368] tabular-nums">
                {activeStation.baseline_exits} riders exiting in {activeStation.next_train_eta_min} min · {activeStation.feeder_bus.route}
              </p>
              <p className="font-display text-[15px] font-semibold text-[#202124]">
                Shared autos ready toward {activeStation.auto_pool.corridor}
              </p>
            </div>
          )}

          {/* Unified Recommendation Cards */}
          <div className="space-y-4">
            <AnimatePresence initial={false}>
              {visibleRecommendations.map((rec) => {
                const matchingAnalysis =
                  latestAnalysis?.recommendation.id === rec.id ? latestAnalysis : null;

                return (
                  <UnifiedDispatchCard
                    key={rec.id}
                    rec={rec}
                    analysisContext={matchingAnalysis?.perception.weather_or_condition}
                    isLiveGemini={
                      matchingAnalysis
                        ? !(matchingAnalysis.is_fallback || matchingAnalysis.used_fallback)
                        : undefined
                    }
                    isSelectedStation={rec.station_id === activeStationId}
                    onSelectStation={() => setActiveStationId(rec.station_id)}
                    onAccept={() => handleDispatchDecision(rec.station_id, rec.id, "accept")}
                    onDismiss={() => handleDispatchDecision(rec.station_id, rec.id, "dismiss")}
                  />
                );
              })}
            </AnimatePresence>

            {visibleRecommendations.length === 0 && (
              <div className="bg-white rounded-xl border border-[#E0E3E7] p-6 text-center">
                <CheckCircle2 className="w-6 h-6 text-[#1E8E3E] mx-auto" />
                <p className="font-display text-[15px] font-medium text-[#202124] mt-2">
                  All corridors balanced
                </p>
                <p className="text-[13px] text-[#5F6368] mt-1">
                  Use Scan Coach or Simulate Surge to test live dispatch sync.
                </p>
              </div>
            )}
          </div>

          {/* Rider Destination Split (moved cleanly into the right panel) */}
          <section className="bg-white rounded-xl border border-[#E0E3E7] shadow-sm p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <h2 className="font-display text-[15px] font-medium text-[#202124]">
                Rider Destination Split
              </h2>
              <span className="text-[12px] text-[#5F6368] truncate">
                {activeStation.short_name}
              </span>
            </div>

            <div className="space-y-3">
              {sortedSplits.map(([dest, pct]) => (
                <div key={dest} className="flex items-center gap-3 text-[13px]">
                  <span className="w-28 truncate text-[#202124] font-medium">{dest}</span>
                  <div className="flex-1 h-2 bg-[#F1F3F4] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#1A73E8] rounded-full transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="w-9 text-right text-[#5F6368] tabular-nums">{pct}%</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </aside>

      <QrModal
        station={activeStation}
        isOpen={qrOpen}
        onClose={() => setQrOpen(false)}
      />
    </div>
  );
};

interface UnifiedDispatchCardProps {
  rec: DispatchRecommendation;
  analysisContext?: string;
  isLiveGemini?: boolean;
  isSelectedStation: boolean;
  onSelectStation: () => void;
  onAccept: () => void;
  onDismiss: () => void;
}

const UnifiedDispatchCard: React.FC<UnifiedDispatchCardProps> = ({
  rec,
  analysisContext,
  isLiveGemini,
  isSelectedStation,
  onSelectStation,
  onAccept,
  onDismiss,
}) => {
  const line = METRO_LINES[rec.line_id];
  const sev = SEVERITY_BADGE[rec.severity];

  if (rec.status === "accepted") {
    return (
      <motion.div
        layout
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.22, ease: MATERIAL_EASE }}
        onClick={onSelectStation}
        className="flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl bg-[#E6F4EA] border border-[#1E8E3E]/35 text-[#137333] cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="w-4 h-4 text-[#1E8E3E] shrink-0" />
          <span className="text-[13px] font-medium truncate">
            Synced · {rec.bus_route} active ({rec.station_name.split(" (")[0]})
          </span>
        </div>
      </motion.div>
    );
  }

  const contextCondition = analysisContext || rec.context_tags[0] || "Peak office rush";
  const contextLine = `${rec.estimated_exits} riders exiting in ${rec.next_train_eta_min} min · ${contextCondition}`;
  const cleanTitle =
    rec.action_type === "dispatch_extra_feeder"
      ? `Dispatch 1 extra feeder (${rec.bus_route})`
      : `Hold ${rec.bus_route} for ${rec.hold_minutes ?? 3} min`;

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 20 }}
      transition={{ duration: 0.22, ease: MATERIAL_EASE }}
      onClick={onSelectStation}
      className={`relative bg-white rounded-xl border overflow-hidden shadow-sm cursor-pointer transition-colors ${
        isSelectedStation ? "border-[#1A73E8] ring-2 ring-[#1A73E8]/15" : "border-[#E0E3E7]"
      }`}
    >
      <div
        className="absolute left-0 top-0 bottom-0 w-[3px]"
        style={{ backgroundColor: line.color }}
      />

      <div className="p-5 pl-6 space-y-3">
        {/* Header: Station Name + Surge Badge */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-[#5F6368] truncate">
            {rec.station_name}
          </span>

          <div className="flex items-center gap-2 shrink-0">
            {isLiveGemini !== undefined && (
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                  isLiveGemini ? "text-[#1E8E3E]" : "text-[#E37400]"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isLiveGemini ? "bg-[#1E8E3E]" : "bg-[#E37400]"
                  }`}
                />
                {isLiveGemini ? "Gemini Live" : "Demo Fallback"}
              </span>
            )}
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${sev.bg} ${sev.text}`}
            >
              {sev.label}
            </span>
          </div>
        </div>

        {/* 1 Short Line of Context + Clear Action Title */}
        <div>
          <p className="text-[13px] text-[#5F6368] tabular-nums">{contextLine}</p>
          <h2 className="font-display text-[16px] font-semibold text-[#202124] mt-1">
            {cleanTitle}
          </h2>
        </div>

        {/* Two Clean Buttons */}
        <div
          className="pt-1 flex items-center gap-2.5"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onAccept}
            className="flex-1 h-9 px-4 rounded-lg bg-[#1A73E8] text-white text-[13px] font-medium hover:bg-[#1557B0] transition-colors"
          >
            Accept Dispatch
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="h-9 px-3.5 rounded-lg border border-[#E0E3E7] bg-white text-[#5F6368] text-[13px] font-medium hover:bg-[#F8F9FA] hover:text-[#202124] inline-flex items-center gap-1 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            <span>Dismiss</span>
          </button>
        </div>
      </div>
    </motion.article>
  );
};
