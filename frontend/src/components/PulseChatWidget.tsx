import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { TrainFront, ArrowUp, X, MapPin, Loader2 } from "lucide-react";
import { sendChatQueryApi, type ChatMessageItem } from "../services/api";
import type { LineId, StationState } from "../types/transit";

interface PulseChatWidgetProps {
  stations: StationState[];
  activeStationId: string;
  lineFilter: LineId | "all";
  onSelectStation: (stationId: string, lineId?: LineId) => void;
}

const QUICK_PROMPTS = ["Worst surge?", "Hold which bus?", "Active station status?"];

function renderFormattedReply(content: string): React.ReactNode {
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  return (
    <div className="space-y-1.5">
      {lines.map((line, i) => {
        if (line.startsWith("**") && line.endsWith("**") && line.length > 4) {
          return (
            <p key={i} className="font-display text-[13px] font-semibold text-[#202124]">
              {line.slice(2, -2)}
            </p>
          );
        }
        if (line.startsWith("→")) {
          const clean = line.replace(/^→\s*/, "").replace(/\*\*/g, "");
          return (
            <div
              key={i}
              className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-[#E8F0FE] text-[#1557B0] text-[11.5px] font-medium leading-snug"
            >
              {clean}
            </div>
          );
        }
        if (line.startsWith("•") || line.startsWith("-")) {
          const text = line.replace(/^[•-]\s*/, "").replace(/\*\*/g, "");
          return (
            <div key={i} className="flex items-start gap-1.5 text-[12px] text-[#3C4043] leading-snug">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#1A73E8] shrink-0" />
              <span>{text}</span>
            </div>
          );
        }
        return (
          <p key={i} className="text-[12px] text-[#202124] leading-relaxed">
            {line.replace(/\*\*/g, "")}
          </p>
        );
      })}
    </div>
  );
}

export const PulseChatWidget: React.FC<PulseChatWidgetProps> = ({
  stations,
  activeStationId,
  lineFilter,
  onSelectStation,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending, isOpen]);

  useEffect(() => {
    if (isOpen) {
      const id = window.setTimeout(() => inputRef.current?.focus(), 140);
      return () => window.clearTimeout(id);
    }
  }, [isOpen]);

  const sendMessage = async (textOverride?: string) => {
    const query = (textOverride ?? input).trim();
    if (!query || isSending) return;

    setIsOpen(true);
    setInput("");
    const userMsg: ChatMessageItem = { role: "user", content: query };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setIsSending(true);

    try {
      const { response } = await sendChatQueryApi({
        message: query,
        stationId: activeStationId,
        lineFilter,
        history: nextHistory.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        stations,
      });

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: response.reply,
          suggestedStationId: response.suggested_station_id,
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage();
  };

  const handleJumpStation = (stationId: string) => {
    const target = stations.find((s) => s.id === stationId);
    onSelectStation(stationId, target?.line_id);
  };

  return (
    <div
      className="absolute bottom-5 left-5 z-30 select-text"
      onClick={(e) => e.stopPropagation()}
    >
      <AnimatePresence mode="wait">
        {isOpen ? (
          <motion.div
            key="chat-panel"
            initial={{ opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
            className="w-[340px] sm:w-[410px] bg-white border border-[#E0E3E7] rounded-2xl shadow-xl overflow-hidden flex flex-col"
          >
            <div className="h-[3px] w-full bg-[#1A73E8]" />

            {/* Clean Single Header */}
            <div className="px-4 py-3 border-b border-[#E0E3E7] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <TrainFront className="w-4 h-4 text-[#1A73E8] shrink-0" />
                <span className="font-display text-[14px] font-semibold text-[#202124] truncate">
                  Pulse AI
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E6F4EA] text-[#137333] text-[10px] font-medium shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#1E8E3E]" />
                  Live
                </span>
              </div>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close Pulse AI"
                className="p-1 rounded-lg text-[#5F6368] hover:bg-[#F1F3F4] hover:text-[#202124] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Spacious Messages Thread */}
            <div
              ref={scrollRef}
              className="p-4 space-y-3 min-h-[220px] max-h-[340px] overflow-y-auto rail-scroll bg-white"
            >
              {messages.length === 0 ? (
                <div className="space-y-3 py-2">
                  <p className="text-[12.5px] text-[#5F6368] leading-relaxed">
                    Ask about live station surges, feeder bus holds, or shared-auto pools across Pune Metro.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {QUICK_PROMPTS.map((qp) => (
                      <button
                        key={qp}
                        type="button"
                        onClick={() => void sendMessage(qp)}
                        className="px-3 py-1.5 rounded-full bg-[#F8F9FA] border border-[#E0E3E7] hover:border-[#1A73E8] hover:text-[#1A73E8] text-[12px] font-medium text-[#202124] transition-colors cursor-pointer"
                      >
                        {qp}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg, idx) => {
                  const isUser = msg.role === "user";
                  const suggestedStation = msg.suggestedStationId
                    ? stations.find((s) => s.id === msg.suggestedStationId)
                    : undefined;

                  return (
                    <div
                      key={idx}
                      className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                    >
                      {isUser ? (
                        <div className="max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2 text-[12.5px] bg-[#1A73E8] text-white leading-snug">
                          {msg.content}
                        </div>
                      ) : (
                        <div className="w-full rounded-xl p-3 bg-[#F8F9FA] border border-[#E0E3E7]">
                          {renderFormattedReply(msg.content)}
                        </div>
                      )}

                      {!isUser && suggestedStation && (
                        <button
                          type="button"
                          onClick={() => handleJumpStation(suggestedStation.id)}
                          className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#E8F0FE] text-[#1A73E8] hover:bg-[#D2E3FC] text-[11px] font-medium transition-colors cursor-pointer"
                        >
                          <MapPin className="w-3 h-3" />
                          <span>Focus {suggestedStation.short_name}</span>
                        </button>
                      )}
                    </div>
                  );
                })
              )}

              {isSending && (
                <div className="flex items-center gap-2 text-[12px] text-[#5F6368]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1A73E8]" />
                  <span>Analyzing live state...</span>
                </div>
              )}
            </div>

            {/* Clean Seamless Composer */}
            <form
              onSubmit={handleSubmit}
              className="px-3.5 py-2.5 border-t border-[#E0E3E7] bg-[#F8F9FA] flex items-center gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask Pulse AI..."
                className="flex-1 min-w-0 bg-transparent px-1 text-[13px] text-[#202124] placeholder:text-[#5F6368] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSending || !input.trim()}
                aria-label="Send message"
                className="w-8 h-8 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-[#DADCE0] text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <ArrowUp className="w-4 h-4" />
              </button>
            </form>
          </motion.div>
        ) : (
          <motion.div
            key="chat-launcher"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
            className="relative inline-flex items-center justify-center"
          >
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full bg-[#1A73E8]/35 animate-ping"
            />
            <motion.button
              type="button"
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.94 }}
              onClick={() => setIsOpen(true)}
              aria-label="Open Pulse AI Metro Assistant"
              title="Pulse AI · Metro Dispatch Assistant"
              className="relative w-12 h-12 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] text-white flex items-center justify-center shadow-lg ring-4 ring-[#1A73E8]/25 transition-colors cursor-pointer"
            >
              <TrainFront className="w-5 h-5" />
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#1E8E3E] border-2 border-white"
              />
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
