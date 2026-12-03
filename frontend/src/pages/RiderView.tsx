import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { CheckCircle2, IndianRupee } from "lucide-react";
import { useTransit } from "../context/TransitContext";
import { METRO_LINES, RIDER_DESTINATION_CHIPS } from "../data/puneMetroData";

const MATERIAL_EASE: [number, number, number, number] = [0.2, 0, 0, 1];

export const RiderView: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    stations,
    activeStationId,
    setActiveStationId,
    signalRiderDestination,
    joinAutoPool,
  } = useTransit();

  const paramStation = searchParams.get("station");
  const resolvedStation = useMemo(() => {
    const byParam = paramStation
      ? stations.find((s) => s.id === paramStation)
      : undefined;
    return byParam ?? stations.find((s) => s.id === activeStationId) ?? stations[0];
  }, [paramStation, stations, activeStationId]);

  const [selectedDest, setSelectedDest] = useState<string>(
    resolvedStation.auto_pool.corridor
  );
  const [joinedPool, setJoinedPool] = useState(false);

  useEffect(() => {
    if (paramStation && stations.some((s) => s.id === paramStation)) {
      setActiveStationId(paramStation);
    }
  }, [paramStation, stations, setActiveStationId]);

  useEffect(() => {
    setSelectedDest(resolvedStation.auto_pool.corridor);
    setJoinedPool(false);
  }, [resolvedStation.id]);

  useEffect(() => {
    setSelectedDest(resolvedStation.auto_pool.corridor);
  }, [resolvedStation.auto_pool.corridor]);

  const line = METRO_LINES[resolvedStation.line_id];
  const bus = resolvedStation.feeder_bus;
  const pool = resolvedStation.auto_pool;
  const fillPct = Math.min(100, Math.round((pool.seats_filled / pool.seats_total) * 100));
  const isPoolFull = pool.seats_filled >= pool.seats_total;
  const destinationChips = useMemo(() => {
    const keys = Object.keys(resolvedStation.destination_splits);
    return keys.length > 0 ? keys.slice(0, 4) : [...RIDER_DESTINATION_CHIPS];
  }, [resolvedStation.destination_splits]);

  const handleSelectChip = async (dest: string) => {
    setSelectedDest(dest);
    await signalRiderDestination(resolvedStation.id, dest);
  };

  const handleTogglePool = async () => {
    if (joinedPool) {
      setJoinedPool(false);
      await joinAutoPool(resolvedStation.id, selectedDest, true);
    } else {
      setJoinedPool(true);
      await joinAutoPool(resolvedStation.id, selectedDest, false);
    }
  };

  return (
    <main className="min-h-[calc(100vh-56px)] bg-[#F8F9FA] pt-8 pb-24 px-4 flex justify-center">
      <div className="w-full max-w-md mx-auto space-y-5">
        {/* Simple Station Header */}
        <section className="bg-white rounded-2xl border border-[#E0E3E7] shadow-sm overflow-hidden">
          <div className="h-[3px] w-full" style={{ backgroundColor: line.color }} />

          <div className="p-5 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="font-display text-[20px] font-semibold tracking-tight text-[#202124]">
                {resolvedStation.name}
              </h1>
              <p className="text-[13px] text-[#5F6368] mt-1 tabular-nums">
                {line.name.replace(" · ", " ")} · Next train in {resolvedStation.next_train_eta_min} min
              </p>
            </div>

            <select
              aria-label="Switch Metro Station"
              value={resolvedStation.id}
              onChange={(e) => {
                const nextId = e.target.value;
                setActiveStationId(nextId);
                setSearchParams({ station: nextId });
              }}
              className="h-9 max-w-[138px] rounded-lg border border-[#E0E3E7] bg-[#F8F9FA] px-2.5 text-[13px] font-medium text-[#202124] shrink-0"
            >
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.short_name}
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* Option 1: Feeder Bus Card */}
        <section className="bg-white rounded-2xl border border-[#E0E3E7] shadow-sm p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[13px] text-[#5F6368]">Feeder Bus</p>
              <h2 className="font-display text-[17px] font-semibold text-[#202124] mt-0.5">
                {bus.route}
              </h2>
            </div>

            <p className="font-display text-[22px] font-semibold text-[#202124] tabular-nums">
              {bus.eta_min} min
            </p>
          </div>

          <div className="mt-4">
            {bus.held_for_train ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E6F4EA] text-[#137333] text-[12px] font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Held for your train</span>
              </span>
            ) : (
              <span className="inline-block px-3 py-1 rounded-full bg-[#F1F3F4] text-[#5F6368] text-[12px] font-medium">
                On time
              </span>
            )}
          </div>
        </section>

        {/* Option 2: Shared Auto Card */}
        <section className="bg-white rounded-2xl border border-[#E0E3E7] shadow-sm p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[13px] text-[#5F6368]">Shared Auto</p>
              <h2 className="font-display text-[17px] font-semibold text-[#202124] mt-0.5">
                Towards {selectedDest}
              </h2>
            </div>

            <div className="text-right">
              <p className="inline-flex items-center font-display text-[18px] font-semibold text-[#202124] tabular-nums">
                <IndianRupee className="w-4 h-4" />
                <span>{pool.fare_inr}</span>
              </p>
              <p className="text-[12px] font-medium text-[#1E8E3E] tabular-nums mt-0.5">
                {pool.incoming_drivers} autos en route
              </p>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 text-[13px] mb-2">
              <span className="font-medium text-[#5F6368] tabular-nums">
                {pool.seats_filled} of {pool.seats_total} seats filled
              </span>
              {isPoolFull && (
                <span className="text-[12px] font-semibold text-[#137333]">
                  Pool Full · Auto Dispatching
                </span>
              )}
            </div>
            <div className="h-2 w-full bg-[#F1F3F4] rounded-full overflow-hidden">
              <motion.div
                className={`h-full rounded-full ${
                  isPoolFull ? "bg-[#1E8E3E]" : "bg-[#1A73E8]"
                }`}
                animate={{ width: `${fillPct}%` }}
                transition={{ duration: 0.24, ease: MATERIAL_EASE }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleTogglePool}
            className={`w-full min-h-[48px] px-4 rounded-xl text-[14px] font-semibold transition-colors duration-200 flex items-center justify-center gap-2 ${
              joinedPool
                ? "bg-[#E6F4EA] text-[#137333] border border-[#1E8E3E]/40 hover:bg-[#DCEFE2]"
                : "bg-[#1A73E8] hover:bg-[#1557B0] text-white"
            }`}
          >
            {joinedPool ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-[#1E8E3E]" />
                <span>Seat Reserved (₹{pool.fare_inr}) · Leave Pool</span>
              </>
            ) : (
              <span>Join Pool</span>
            )}
          </button>
        </section>

        {/* Destination Chips */}
        <section className="bg-white rounded-2xl border border-[#E0E3E7] shadow-sm p-5">
          <p className="text-[13px] font-medium text-[#202124] mb-3">
            Where are you heading?
          </p>
          <div className="flex flex-wrap gap-2">
            {destinationChips.map((dest) => {
              const active = selectedDest === dest;
              return (
                <button
                  key={dest}
                  type="button"
                  onClick={() => handleSelectChip(dest)}
                  className={`h-9 px-3.5 rounded-full text-[13px] font-medium border transition-colors duration-200 ${
                    active
                      ? "bg-[#E8F0FE] border-[#1A73E8] text-[#1A73E8]"
                      : "bg-[#F8F9FA] border-[#E0E3E7] text-[#202124] hover:bg-[#F1F3F4]"
                  }`}
                >
                  {dest}
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </main>
  );
};
