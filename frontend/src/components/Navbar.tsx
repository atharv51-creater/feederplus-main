import React, { useState } from "react";
import { Link } from "react-router-dom";
import { RotateCcw } from "lucide-react";
import { useTransit } from "../context/TransitContext";
import { RoleDock } from "./RoleDock";

export const Navbar: React.FC = () => {
  const { backendOnline, isResetting, resetDemo } = useTransit();
  const [justReset, setJustReset] = useState(false);

  const handleReset = async () => {
    if (isResetting) return;
    await resetDemo();
    setJustReset(true);
    window.setTimeout(() => setJustReset(false), 1600);
  };

  return (
    <header className="sticky top-0 z-40 h-14 bg-white border-b border-[#E0E3E7]">
      <div className="h-full max-w-[1600px] mx-auto px-3 sm:px-5 flex items-center justify-between sm:grid sm:grid-cols-3 gap-2">
        {/* Clickable Wordmark -> /dispatcher */}
        <div className="flex items-center justify-start min-w-0">
          <Link
            to="/dispatcher"
            className="flex items-center gap-2.5 min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
          >
            <div className="w-8 h-8 rounded-lg bg-[#1A73E8] flex items-center justify-center shrink-0 shadow-xs">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M3 13h4l2.5-6.5L14 18l2.5-7 2 2H21"
                  stroke="#FFFFFF"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div className="flex items-baseline gap-2 truncate">
              <span className="font-display text-[17px] font-semibold tracking-tight text-[#202124]">
                FeederPulse
              </span>
              <span className="hidden md:inline-block text-[11px] uppercase tracking-wider font-medium text-[#5F6368]">
                Pune Metro
              </span>
            </div>
          </Link>
        </div>

        {/* Top-Middle Apple-Style Magnification Role Dock */}
        <RoleDock />

        {/* Right-aligned Live Sync pill (triggers POST /api/reset) */}
        <div className="flex items-center justify-end sm:justify-self-end">
          <button
            type="button"
            onClick={handleReset}
            disabled={isResetting}
            title="Reset demo state"
            aria-label="Live Sync — click to reset demo state"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#E0E3E7] bg-white hover:bg-[#F8F9FA] text-[12px] font-medium text-[#202124] transition-colors duration-200 disabled:opacity-60 cursor-pointer"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                backendOnline ? "bg-[#1E8E3E] animate-pulse" : "bg-[#E37400]"
              }`}
            />
            <span className="hidden sm:inline">{justReset ? "Synced" : "Live Sync"}</span>
            <RotateCcw
              className={`w-3 h-3 text-[#5F6368] ${isResetting ? "animate-spin" : ""}`}
            />
          </button>
        </div>
      </div>
    </header>
  );
};
