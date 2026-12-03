import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";
import { X, Copy, Check, ExternalLink, QrCode } from "lucide-react";
import { METRO_LINES } from "../data/puneMetroData";
import type { StationState } from "../types/transit";

interface QrModalProps {
  station: StationState;
  isOpen: boolean;
  onClose: () => void;
}

export const QrModal: React.FC<QrModalProps> = ({ station, isOpen, onClose }) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const riderPath = `/rider?station=${encodeURIComponent(station.id)}`;
  const fullUrl =
    typeof window !== "undefined" ? `${window.location.origin}${riderPath}` : riderPath;
  const line = METRO_LINES[station.line_id];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#202124]/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-2xl border border-[#E0E3E7] shadow-lg overflow-hidden"
          >
        <div className="h-[3px] w-full" style={{ backgroundColor: line.color }} />

        <div className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-medium text-[#5F6368]">
                <QrCode className="w-3.5 h-3.5 text-[#1A73E8]" />
                <span>Exit-Gate Commuter QR</span>
              </div>
              <h2
                id="qr-modal-title"
                className="font-display text-[18px] font-semibold tracking-tight text-[#202124] mt-1"
              >
                {station.name}
              </h2>
              <span
                className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${line.pillBg} ${line.pillText}`}
              >
                {line.name}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#5F6368] hover:bg-[#F1F3F4] hover:text-[#202124]"
              aria-label="Close QR modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-5 flex flex-col items-center justify-center bg-[#F8F9FA] border border-[#E0E3E7] rounded-xl p-5">
            <div className="bg-white p-3 rounded-xl border border-[#E0E3E7] shadow-xs">
              <QRCodeSVG
                value={fullUrl}
                size={184}
                level="M"
                bgColor="#FFFFFF"
                fgColor="#202124"
              />
            </div>
            <p className="text-[12px] text-[#5F6368] text-center mt-3">
              Scan at station exit gate for live feeder bus ETA &amp; shared auto pool.
            </p>
          </div>

          <div className="mt-4 flex items-center gap-2 bg-[#F8F9FA] border border-[#E0E3E7] rounded-lg px-2.5 py-1.5">
            <code className="text-[11px] text-[#5F6368] truncate flex-1">{fullUrl}</code>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium text-[#1A73E8] hover:bg-[#E8F0FE] shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? "Copied!" : "Copy Link"}</span>
            </button>
          </div>

          <div className="mt-4 flex items-center gap-2">
            <Link
              to={riderPath}
              onClick={onClose}
              className="flex-1 inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg bg-[#1A73E8] text-white text-[13px] font-medium hover:bg-[#1557B0] transition-colors"
            >
              <span>Open Exit-Gate Sheet</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-lg border border-[#E0E3E7] bg-white text-[13px] font-medium text-[#202124] hover:bg-[#F8F9FA] cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
