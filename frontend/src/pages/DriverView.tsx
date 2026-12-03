import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Volume2, CheckCircle2, Navigation } from "lucide-react";
import { useTransit } from "../context/TransitContext";
import { METRO_LINES } from "../data/puneMetroData";
import { fetchTtsAudioApi } from "../services/api";
import type { DriverLang } from "../types/transit";

const MATERIAL_EASE: [number, number, number, number] = [0.2, 0, 0, 1];

const LANG_OPTIONS: { id: DriverLang; label: string; bcp47: string }[] = [
  { id: "en", label: "English", bcp47: "en-IN" },
  { id: "mr", label: "मराठी", bcp47: "mr-IN" },
  { id: "hi", label: "हिंदी", bcp47: "hi-IN" },
];

const UI_COPY: Record<
  DriverLang,
  {
    exitTitle: (station: string) => string;
    etaText: (minutes: number) => string;
    voiceBtn: string;
    loadingBtn: string;
    speakingBtn: string;
    ctaBtn: string;
    confirmedTitle: string;
    confirmedSub: (station: string, eta: number) => string;
    completeBtn: string;
  }
> = {
  en: {
    exitTitle: (station) => `${station} Exit`,
    etaText: (minutes) => `${minutes} min`,
    voiceBtn: "Play Voice Alert",
    loadingBtn: "Loading Audio...",
    speakingBtn: "Stop Voice Alert",
    ctaBtn: "On My Way",
    confirmedTitle: "En Route · Pickup Active",
    confirmedSub: (station, eta) => `Heading to ${station} Exit · ${eta} min ETA`,
    completeBtn: "Complete Trip",
  },
  mr: {
    exitTitle: (station) => `${station} गेट`,
    etaText: (minutes) => `${minutes} मिनिटे`,
    voiceBtn: "आवाज अलर्ट ऐका",
    loadingBtn: "ऑडिओ लोड होत आहे...",
    speakingBtn: "थांबवा (अलर्ट सुरू आहे)",
    ctaBtn: "मी निघालो आहे",
    confirmedTitle: "प्रवास सुरू · पिकअप सक्रिय",
    confirmedSub: (station, eta) => `${station} गेटकडे रवाना · ${eta} मिनिटे ETA`,
    completeBtn: "ट्रिप पूर्ण करा",
  },
  hi: {
    exitTitle: (station) => `${station} एग्ज़िट`,
    etaText: (minutes) => `${minutes} मिनट`,
    voiceBtn: "वॉइस अलर्ट सुनें",
    loadingBtn: "ऑडियो लोड हो रहा है...",
    speakingBtn: "रोकें (अलर्ट चल रहा है)",
    ctaBtn: "मैं आ रहा हूँ",
    confirmedTitle: "रास्ते में · पिकअप सक्रिय",
    confirmedSub: (station, eta) => `${station} एग्ज़िट की ओर रवाना · ${eta} मिनट ETA`,
    completeBtn: "ट्रिप पूरी करें",
  },
};

export const DriverView: React.FC = () => {
  const {
    stations,
    recommendations,
    activeDriverStationId,
    activeDriverDispatch,
    acceptDriverPickup,
    completeDriverTrip,
  } = useTransit();

  const [lang, setLang] = useState<DriverLang>("en");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const timerRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const playTokenRef = useRef(0);

  const station = useMemo(() => {
    return stations.find((s) => s.id === activeDriverStationId) ?? stations[0];
  }, [stations, activeDriverStationId]);

  const activeRec = useMemo(() => {
    return (
      recommendations.find((r) => r.station_id === station.id && r.status !== "dismissed") ??
      recommendations[0]
    );
  }, [recommendations, station.id]);

  const etaMinutes = activeRec?.next_train_eta_min ?? station.next_train_eta_min ?? 8;
  const line = METRO_LINES[station.line_id];
  const copy = UI_COPY[lang];

  const fallbackAlerts: Record<DriverLang, string> = {
    en: `${station.short_name} Exit · High demand in ${etaMinutes} min · Shared rides to ${station.auto_pool.corridor}`,
    hi: `${station.short_name} एग्ज़िट · ${etaMinutes} मिनट में ज़्यादा भीड़ · ${station.auto_pool.corridor} के लिए शेयर ऑटो`,
    mr: `${station.short_name} गेट · ${etaMinutes} मिनिटांत जास्त गर्दी · ${station.auto_pool.corridor} कडे शेअर रिक्षा`,
  };

  const alertText = activeRec?.driver_alerts?.[lang]
    ? activeRec.driver_alerts[lang]
    : fallbackAlerts[lang];

  const isConfirmed =
    activeDriverDispatch?.driver_accepted === true &&
    activeDriverDispatch?.station_id === station.id;

  const stopCurrentAudio = () => {
    playTokenRef.current += 1;
    if (timerRef.current) {
      globalThis.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setIsLoadingAudio(false);
  };

  useEffect(() => {
    return () => {
      stopCurrentAudio();
    };
  }, [station.id]);

  const handleLanguageChange = (nextLang: DriverLang) => {
    stopCurrentAudio();
    setLang(nextLang);
  };

  const speakWithBrowserFallback = () => {
    const hasSpeech = typeof window !== "undefined" && "speechSynthesis" in window;
    if (hasSpeech) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(alertText);
      const selectedLang = LANG_OPTIONS.find((l) => l.id === lang);
      utterance.lang = selectedLang?.bcp47 ?? "en-IN";
      utterance.rate = 0.96;

      const voices = window.speechSynthesis.getVoices();
      const targetBcp = (selectedLang?.bcp47 ?? "en-IN").toLowerCase();
      const match =
        voices.find((v) => v.lang.toLowerCase() === targetBcp) ??
        voices.find((v) => v.lang.toLowerCase().startsWith(lang));
      if (match) utterance.voice = match;

      utterance.onstart = () => setIsSpeaking(true);
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);

      setIsSpeaking(true);
      window.speechSynthesis.speak(utterance);
      timerRef.current = globalThis.setTimeout(() => setIsSpeaking(false), 4200);
    } else {
      setIsSpeaking(true);
      timerRef.current = globalThis.setTimeout(() => setIsSpeaking(false), 3200);
    }
  };

  const handlePlayVoice = async () => {
    // Clicking again stops playback cleanly
    if (isSpeaking || isLoadingAudio) {
      stopCurrentAudio();
      return;
    }

    const token = ++playTokenRef.current;
    setIsLoadingAudio(true);
    const blob = await fetchTtsAudioApi(alertText, lang);
    if (playTokenRef.current !== token) {
      return;
    }
    setIsLoadingAudio(false);

    if (blob) {
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;

      audio.onplay = () => setIsSpeaking(true);
      audio.onended = () => {
        stopCurrentAudio();
      };
      audio.onerror = () => {
        stopCurrentAudio();
        speakWithBrowserFallback();
      };

      try {
        await audio.play();
        return;
      } catch {
        stopCurrentAudio();
      }
    }

    speakWithBrowserFallback();
  };

  const handleAcceptPickup = async () => {
    await acceptDriverPickup(station.id, etaMinutes, station.auto_pool.corridor);
  };

  const handleCompleteTrip = async () => {
    await completeDriverTrip(station.id);
  };

  return (
    <main className="min-h-[calc(100vh-56px)] bg-[#F8F9FA] px-4 py-8 flex flex-col items-center justify-center">
      <div className="w-full max-w-md space-y-5">
        {/* Clean 3-Way Language Toggle */}
        <div
          role="group"
          aria-label="Driver language selector"
          className="grid grid-cols-3 bg-white border border-[#E0E3E7] rounded-xl p-1 shadow-xs"
        >
          {LANG_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleLanguageChange(opt.id)}
              className={`h-11 rounded-lg text-[14px] font-semibold transition-colors duration-200 ${
                lang === opt.id
                  ? "bg-[#1A73E8] text-white shadow-xs"
                  : "text-[#5F6368] hover:text-[#202124]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Glanceable Single Card */}
        <section className="bg-white rounded-2xl border border-[#E0E3E7] shadow-sm overflow-hidden">
          <div className="h-[3px] w-full" style={{ backgroundColor: line.color }} />

          <div className="p-6 space-y-6">
            {/* Simple Header: Station Name + ETA */}
            <div className="flex items-baseline justify-between gap-3">
              <h1 className="font-display text-[20px] font-semibold tracking-tight text-[#202124]">
                {copy.exitTitle(station.short_name)}
              </h1>
              <span className="text-[16px] font-semibold text-[#D93025] tabular-nums shrink-0">
                {copy.etaText(etaMinutes)}
              </span>
            </div>

            {/* Large Alert Message */}
            <div className="bg-[#F8F9FA] border border-[#E0E3E7] rounded-xl p-5">
              <motion.p
                key={`${station.id}-${lang}`}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: MATERIAL_EASE }}
                className="font-display text-[19px] font-medium text-[#202124] leading-snug"
              >
                {alertText}
              </motion.p>
            </div>

            {/* Clean Action Stack */}
            <div className="space-y-3">
              <button
                type="button"
                onClick={handlePlayVoice}
                className={`w-full min-h-[56px] px-5 rounded-xl border flex items-center justify-between transition-colors duration-200 ${
                  isSpeaking || isLoadingAudio
                    ? "bg-[#E8F0FE] border-[#1A73E8] text-[#1A73E8]"
                    : "bg-white border-[#E0E3E7] text-[#202124] hover:bg-[#F8F9FA]"
                }`}
              >
                <span className="inline-flex items-center gap-2.5 text-[15px] font-medium">
                  <Volume2 className="w-5 h-5 text-[#1A73E8]" />
                  <span>
                    {isLoadingAudio
                      ? copy.loadingBtn
                      : isSpeaking
                      ? copy.speakingBtn
                      : copy.voiceBtn}
                  </span>
                </span>

                <span className="flex items-center gap-1 h-5" aria-hidden="true">
                  {[0.45, 0.95, 0.65, 1, 0.55].map((scale, idx) => (
                    <motion.span
                      key={idx}
                      className="w-1 rounded-full bg-[#1A73E8]"
                      animate={
                        isSpeaking
                          ? { height: ["6px", `${Math.round(scale * 20)}px`, "6px"] }
                          : { height: `${Math.round(scale * 12)}px` }
                      }
                      transition={
                        isSpeaking
                          ? {
                              repeat: Infinity,
                              duration: 0.65,
                              delay: idx * 0.1,
                              ease: "easeInOut",
                            }
                          : { duration: 0.2, ease: MATERIAL_EASE }
                      }
                    />
                  ))}
                </span>
              </button>

              {!isConfirmed ? (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.985 }}
                  onClick={handleAcceptPickup}
                  className="w-full min-h-[56px] px-5 rounded-xl bg-[#1A73E8] hover:bg-[#1557B0] text-white font-display text-[16px] font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors duration-200"
                >
                  <Navigation className="w-5 h-5" />
                  <span>{copy.ctaBtn}</span>
                </motion.button>
              ) : (
                <motion.div
                  initial={{ opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.22, ease: MATERIAL_EASE }}
                  className="w-full min-h-[56px] p-4 rounded-xl bg-[#E6F4EA] border border-[#1E8E3E]/40 text-[#137333] flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <CheckCircle2 className="w-6 h-6 shrink-0 text-[#1E8E3E]" />
                    <div className="min-w-0">
                      <p className="font-display text-[15px] font-semibold">
                        {copy.confirmedTitle}
                      </p>
                      <p className="text-[13px] text-[#137333]/90 mt-0.5 tabular-nums truncate">
                        {copy.confirmedSub(station.short_name, etaMinutes)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCompleteTrip}
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#1E8E3E]/30 text-[12px] font-semibold text-[#137333] hover:bg-[#F6FBF7] shrink-0 transition-colors duration-200"
                  >
                    {copy.completeBtn}
                  </button>
                </motion.div>
              )}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
};
