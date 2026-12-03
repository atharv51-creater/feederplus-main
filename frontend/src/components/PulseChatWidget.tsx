import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Sparkles, Send, ChevronDown, MapPin, Loader2 } from "lucide-react";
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

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending, isOpen]);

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
      className="absolute bottom-4 left-4 z-30 select-text"
      onClick={(e) => e.stopPropagation()}
    >
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
            className="mb-2 w-[300px] sm:w-[328px] bg-white border border-[#E0E3E7] rounded-2xl shadow-lg overflow-hidden flex flex-col"
          >
            {/* Compact Header */}
            <div className="px-3.5 py-2.5 bg-[#F8F9FA] border-b border-[#E0E3E7] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-6 h-6 rounded-lg bg-[#1A73E8] flex items-center justify-center shrink-0">
                  <Sparkles className="w-3.5 h-3.5 text-white" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-[12px] font-semibold text-[#202124] leading-tight truncate">
                    Pulse AI Assistant
                  </p>
                  <p className="text-[10px] text-[#1E8E3E] font-medium leading-tight">
                    Gemini · Live Metro Context
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Minimize chatbot"
                className="p-1 rounded-lg text-[#5F6368] hover:bg-[#E8EAED] hover:text-[#202124] transition-colors cursor-pointer"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>

            {/* Messages Thread */}
            <div
              ref={scrollRef}
              className="p-3 space-y-2.5 max-h-[220px] min-h-[130px] overflow-y-auto rail-scroll bg-white"
            >
              {messages.length === 0 ? (
                <div className="space-y-2">
                  <p className="text-[12px] text-[#5F6368] leading-relaxed">
                    Ask about live station surges, feeder bus holds, or shared-auto pools.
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
                          className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E8F0FE] text-[#1A73E8] hover:bg-[#D2E3FC] text-[11px] font-medium transition-colors cursor-pointer"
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
          </motion.div>
        )}
      </AnimatePresence>

      {/* Always-visible Compact Bottom-Left Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="w-[270px] sm:w-[300px] bg-white border border-[#E0E3E7] rounded-full shadow-sm pl-3 pr-1.5 py-1 flex items-center gap-2 focus-within:border-[#1A73E8] focus-within:ring-2 focus-within:ring-[#1A73E8]/15 transition-all"
      >
        <button
          type="button"
          onClick={() => setIsOpen((v) => !v)}
          aria-label="Toggle Pulse AI chat"
          className="flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#1A73E8]" />
          <span className="w-1.5 h-1.5 rounded-full bg-[#1E8E3E]" />
        </button>

        <input
          type="text"
          value={input}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Pulse AI about surges..."
          className="flex-1 min-w-0 bg-transparent text-[12px] text-[#202124] placeholder:text-[#5F6368] focus:outline-none"
        />

        <button
          type="submit"
          disabled={isSending || !input.trim()}
          aria-label="Send message"
          className="w-7 h-7 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-[#E8EAED] disabled:text-[#9AA0A6] text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
};
