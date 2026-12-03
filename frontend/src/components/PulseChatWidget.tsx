import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  TrainFront,
  Send,
  X,
  MapPin,
  Loader2,
  Sparkles,
} from "lucide-react";
import { sendChatQueryApi, type ChatMessageItem } from "../services/api";
import type { LineId, StationState } from "../types/transit";

interface PulseChatWidgetProps {
  stations: StationState[];
  activeStationId: string;
  lineFilter: LineId | "all";
  onSelectStation: (stationId: string, lineId?: LineId) => void;
}

const QUICK_PROMPTS = [
  "Where is the worst surge?",
  "Active station status?",
  "Which bus to hold?",
];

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
      const id = window.setTimeout(() => inputRef.current?.focus(), 120);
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
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
            className="mb-3 w-[308px] sm:w-[336px] bg-white border border-[#E0E3E7] rounded-2xl shadow-xl overflow-hidden flex flex-col"
          >
            {/* Header */}
            <div className="px-3.5 py-2.5 bg-[#F8F9FA] border-b border-[#E0E3E7] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-full bg-[#1A73E8] flex items-center justify-center shrink-0">
                  <TrainFront className="w-4 h-4 text-white" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-[13px] font-semibold text-[#202124] leading-tight truncate">
                    Pulse AI Assistant
                  </p>
                  <p className="text-[10px] text-[#1E8E3E] font-medium leading-tight inline-flex items-center gap-1">
                    <Sparkles className="w-2.5 h-2.5" />
                    <span>Gemini · Live Metro Context</span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close chatbot"
                className="p-1.5 rounded-full text-[#5F6368] hover:bg-[#E8EAED] hover:text-[#202124] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Messages Thread */}
            <div
              ref={scrollRef}
              className="p-3 space-y-2.5 max-h-[230px] min-h-[140px] overflow-y-auto rail-scroll bg-white"
            >
              {messages.length === 0 ? (
                <div className="space-y-2.5">
                  <p className="text-[12px] text-[#5F6368] leading-relaxed">
                    Ask about live Pune Metro surges, feeder bus holds, or shared-auto availability.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_PROMPTS.map((qp) => (
                      <button
                        key={qp}
                        type="button"
                        onClick={() => void sendMessage(qp)}
                        className="px-2.5 py-1 rounded-full bg-[#F1F3F4] hover:bg-[#E8F0FE] hover:text-[#1A73E8] text-[11px] font-medium text-[#202124] transition-colors cursor-pointer"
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
                      <div
                        className={`max-w-[90%] rounded-xl px-3 py-2 text-[12px] leading-snug ${
                          isUser
                            ? "bg-[#1A73E8] text-white"
                            : "bg-[#F1F3F4] text-[#202124]"
                        }`}
                      >
                        {msg.content}
                      </div>

                      {!isUser && suggestedStation && (
                        <button
                          type="button"
                          onClick={() => handleJumpStation(suggestedStation.id)}
                          className="mt-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E8F0FE] text-[#1A73E8] hover:bg-[#D2E3FC] text-[11px] font-medium transition-colors cursor-pointer"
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
                <div className="flex items-center gap-1.5 text-[11px] text-[#5F6368]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1A73E8]" />
                  <span>Thinking...</span>
                </div>
              )}
            </div>

            {/* Input Form inside Expanded Card */}
            <form
              onSubmit={handleSubmit}
              className="p-2.5 bg-[#F8F9FA] border-t border-[#E0E3E7] flex items-center gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about surges, buses, autos..."
                className="flex-1 min-w-0 h-8 px-3 rounded-full bg-white border border-[#E0E3E7] text-[12px] text-[#202124] placeholder:text-[#5F6368] focus:outline-none focus:border-[#1A73E8]"
              />
              <button
                type="submit"
                disabled={isSending || !input.trim()}
                aria-label="Send message"
                className="w-8 h-8 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-[#E8EAED] disabled:text-[#9AA0A6] text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Highlighted Circular Metro Train Chatbot Launcher */}
      <div className="relative inline-flex items-center justify-center">
        {!isOpen && (
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full bg-[#1A73E8]/35 animate-ping"
          />
        )}
        <motion.button
          type="button"
          whileHover={{ scale: 1.06 }}
          whileTap={{ scale: 0.94 }}
          onClick={() => setIsOpen((v) => !v)}
          aria-label={isOpen ? "Close Metro AI Assistant" : "Open Metro AI Assistant"}
          title="Pulse AI · Metro Dispatch Assistant"
          className={`relative w-12 h-12 rounded-full flex items-center justify-center shadow-lg ring-4 transition-colors cursor-pointer ${
            isOpen
              ? "bg-[#202124] text-white ring-[#202124]/15"
              : "bg-[#1A73E8] hover:bg-[#1557B0] text-white ring-[#1A73E8]/25"
          }`}
        >
          {isOpen ? (
            <X className="w-5 h-5" />
          ) : (
            <TrainFront className="w-5 h-5" />
          )}
          {!isOpen && (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#1E8E3E] border-2 border-white"
            />
          )}
        </motion.button>
      </div>
    </div>
  );
};
