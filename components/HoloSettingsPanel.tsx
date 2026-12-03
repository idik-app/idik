"use client";
import { useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  useUI,
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_STEP,
  clampUiZoomPercent,
  type VantaBackgroundMode,
} from "@/contexts/UIContext";
import { useTheme } from "@/contexts/ThemeContext";
import { CloudFog, EyeOff, Sparkles, Waves, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { UI_LAYERS } from "@/lib/ui/layers";
import RoughNotationHighlight from "@/components/ui/RoughNotationHighlight";
import SelectionLottieBadge from "@/components/ui/SelectionLottieBadge";

type TransitionMode = "fast" | "smooth" | "cinematic";

export default function HoloSettingsPanel() {
  const {
    isSettingsOpen,
    toggleSettings,
    transitionMode,
    setTransitionMode,
    themeMode,
    setThemeMode,
    uiZoomPercent,
    setUiZoomPercent,
    vantaMode,
    setVantaMode,
  } = useUI();

  const { toggleTheme } = useTheme();

  // Sinkronkan "Theme Color" dengan mode terang/gelap Tailwind.
  // neo-white => siang (light), selain itu => malam (dark)
  useEffect(() => {
    const desiredTheme = themeMode === "neo-white" ? "light" : "dark";
    if (typeof document === "undefined") return;
    const currentTheme = document.documentElement.classList.contains("light")
      ? "light"
      : "dark";
    if (currentTheme !== desiredTheme) toggleTheme();
  }, [themeMode, toggleTheme]);

  return (
    <AnimatePresence>
      {isSettingsOpen && (
        <motion.div
          key="holo-settings"
          initial={{ x: 320, opacity: 0, filter: "blur(10px)" }}
          animate={{ x: 0, opacity: 1, filter: "blur(0px)" }}
          exit={{ x: 320, opacity: 0, filter: "blur(10px)" }}
          transition={{ duration: 0.6, ease: [0.33, 1, 0.68, 1] }}
          className={cn(
            "fixed top-0 right-0 h-full w-72",
            UI_LAYERS.settingsPanel,
            "bg-[#09131e] border-l border-cyan-400/20 text-cyan-200 p-4 flex flex-col justify-between",
          )}
        >
          {/* HEADER */}
          <div className="flex items-center justify-between mb-4 border-b border-cyan-500/20 pb-2">
            <h2 className="text-lg font-bold tracking-widest text-cyan-300 drop-shadow-[0_0_6px_#00e0ff]">
              SETTINGS
            </h2>
            <button
              onClick={toggleSettings}
              className="text-cyan-400 hover:text-cyan-200 transition"
            >
              <X size={22} />
            </button>
          </div>

          {/* BODY */}
          <div className="space-y-6 text-sm flex-1 overflow-y-auto pr-1">
            {/* Latar Animasi Vanta */}
            <div>
              <h3 className="font-semibold text-white mb-1.5 uppercase tracking-wider text-xs">
                Latar Animasi (Vanta)
              </h3>
              <p className="text-[11px] text-white/85 mb-2 leading-snug">
                Mode Gantian menukar Fog dan Waves otomatis tiap 60 detik.
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "auto", label: "Gantian", Icon: Sparkles },
                    { id: "fog", label: "Fog", Icon: CloudFog },
                    { id: "waves", label: "Waves", Icon: Waves },
                    { id: "off", label: "Mati", Icon: EyeOff },
                  ] as const
                ).map(({ id, label, Icon }) => {
                  const active = vantaMode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setVantaMode(id as VantaBackgroundMode)}
                      className={cn(
                        "flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition",
                        active
                          ? "border-cyan-400 bg-cyan-500/20 text-white"
                          : "border-cyan-500/30 bg-cyan-950/40 text-white/85 hover:border-cyan-400/60 hover:text-white",
                      )}
                    >
                      <Icon size={14} aria-hidden />
                      <RoughNotationHighlight
                        show={active}
                        type="underline"
                        color="#22d3ee"
                        strokeWidth={1.75}
                        padding={[0, 1]}
                        animationDuration={340}
                      >
                        <span>{label}</span>
                      </RoughNotationHighlight>
                      <SelectionLottieBadge
                        active={active}
                        variant="check"
                        tone="cyan"
                        size={14}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Transition Mode */}
            <div>
              <h3 className="font-semibold text-cyan-400 mb-2 uppercase tracking-wider">
                Transition Mode
              </h3>
              <select
                value={transitionMode}
                onChange={(e) =>
                  setTransitionMode(e.target.value as TransitionMode)
                }
                className="w-full bg-cyan-950/50 border border-cyan-500/30 rounded-md px-2 py-1.5 outline-none text-cyan-100 hover:border-cyan-400/60 transition"
              >
                <option value="fast">⚡ Fast</option>
                <option value="smooth">🌙 Smooth</option>
                <option value="cinematic">🎬 Cinematic</option>
              </select>
            </div>

            {/* Theme */}
            <div>
              <h3 className="font-semibold text-cyan-400 mb-2 uppercase tracking-wider">
                Theme Color
              </h3>
              <div className="flex gap-3">
                {[
                  {
                    id: "gold-cyan",
                    label: "Gold-Cyan",
                    color: "from-yellow-400 to-cyan-400",
                  },
                  {
                    id: "neo-white",
                    label: "Neo-White",
                    color: "from-gray-200 to-gray-500",
                  },
                  {
                    id: "dark-clinical",
                    label: "Dark-Clinical",
                    color: "from-[#0a101a] to-[#1a2c38]",
                  },
                ].map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setThemeMode(t.id as any)}
                    className={`relative w-10 h-10 rounded-full bg-gradient-to-br ${t.color}
                      shadow-[0_0_10px_rgba(0,255,255,0.3)] hover:scale-110 transition`}
                    title={t.label}
                  >
                    {themeMode === t.id && (
                      <div className="absolute inset-0 rounded-full ring-2 ring-cyan-300" />
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Zoom tampilan */}
            <div>
              <h3 className="font-semibold text-cyan-400 mb-2 uppercase tracking-wider">
                Zoom tampilan
              </h3>
              <p className="text-[11px] text-cyan-500/80 mb-2 leading-snug">
                Memperbesar atau memperkecil isi halaman di bawah bar tab. Topbar,
                tab menu, dan sidebar tidak ikut zoom. Disimpan di perangkat ini.
              </p>
              <div className="flex items-center gap-2 mb-2">
                <input
                  type="range"
                  min={UI_ZOOM_MIN}
                  max={UI_ZOOM_MAX}
                  step={UI_ZOOM_STEP}
                  value={uiZoomPercent}
                  onChange={(e) =>
                    setUiZoomPercent(clampUiZoomPercent(Number(e.target.value)))
                  }
                  className="flex-1 min-w-0 accent-cyan-400 cursor-pointer"
                  aria-valuemin={UI_ZOOM_MIN}
                  aria-valuemax={UI_ZOOM_MAX}
                  aria-valuenow={uiZoomPercent}
                />
                <input
                  type="number"
                  min={UI_ZOOM_MIN}
                  max={UI_ZOOM_MAX}
                  step={UI_ZOOM_STEP}
                  value={uiZoomPercent}
                  onChange={(e) => {
                    const n = parseInt(e.target.value, 10);
                    if (!Number.isNaN(n)) setUiZoomPercent(clampUiZoomPercent(n));
                  }}
                  className="w-14 rounded-md border border-cyan-500/35 bg-cyan-950/50 px-1.5 py-1 text-center text-xs text-cyan-100 outline-none focus:border-cyan-400/60"
                  aria-label="Persentase zoom"
                />
                <span className="text-[11px] text-cyan-400/90">%</span>
              </div>
              <button
                type="button"
                onClick={() => setUiZoomPercent(100)}
                className="w-full rounded-md border border-cyan-500/40 bg-cyan-950/40 py-1.5 text-xs text-cyan-200 hover:bg-cyan-900/50 transition"
              >
                Reset ke 100%
              </button>
            </div>

            {/* Glow Intensity (Future Hook) */}
            <div>
              <h3 className="font-semibold text-cyan-400 mb-2 uppercase tracking-wider">
                Glow Intensity
              </h3>
              <input
                type="range"
                min="0"
                max="2"
                step="1"
                className="w-full accent-cyan-400 cursor-pointer"
                onChange={(e) =>
                  document.documentElement.style.setProperty(
                    "--holo-glow-intensity",
                    e.target.value
                  )
                }
              />
              <div className="flex justify-between text-[10px] text-cyan-500/70 mt-1">
                <span>Low</span>
                <span>Normal</span>
                <span>High</span>
              </div>
            </div>
          </div>

          {/* FOOTER */}
          <div className="text-center mt-4 text-xs text-cyan-500/70 tracking-widest">
            IDIK-APP v5.6 • JARVIS Hologram Control
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
