"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/contexts/ThemeContext";
import { useUI } from "@/contexts/UIContext";
import { UI_LAYERS } from "@/lib/ui/layers";
import { cn } from "@/lib/utils";

type ActiveEffect = "fog" | "waves";

interface VantaInstance {
  destroy: () => void;
  resize?: () => void;
}

const AUTO_SWITCH_INTERVAL_MS = 60_000;
const FADE_SWAP_MS = 320;

function getEffectOptions(
  effect: ActiveEffect,
  isLight: boolean,
): Record<string, unknown> {
  if (effect === "fog") {
    return isLight
      ? {
          highlightColor: 0xf8fafc,
          midtoneColor: 0xdbeafe,
          lowlightColor: 0x94a3b8,
          baseColor: 0xe2e8f0,
          blurFactor: 0.62,
          speed: 0.85,
          zoom: 1.05,
        }
      : {
          highlightColor: 0x164e63,
          midtoneColor: 0x0f2942,
          lowlightColor: 0x071320,
          baseColor: 0x0b111a,
          blurFactor: 0.64,
          speed: 0.8,
          zoom: 1.0,
        };
  }

  return isLight
    ? {
        color: 0x93b4cc,
        shininess: 18,
        waveHeight: 11,
        waveSpeed: 0.42,
        zoom: 0.88,
      }
    : {
        color: 0x0c2438,
        shininess: 22,
        waveHeight: 12,
        waveSpeed: 0.42,
        zoom: 0.86,
      };
}

export default function VantaGlobalBackground() {
  const { theme } = useTheme();
  const { vantaMode } = useUI();
  const isLight = theme === "light";

  const containerRef = useRef<HTMLDivElement | null>(null);
  const effectRef = useRef<VantaInstance | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [autoEffect, setAutoEffect] = useState<ActiveEffect>("fog");
  const [canvasVisible, setCanvasVisible] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setPrefersReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const enabled = vantaMode !== "off" && !prefersReducedMotion;
  const activeEffect: ActiveEffect =
    vantaMode === "fog" || vantaMode === "waves" ? vantaMode : autoEffect;

  // Mode "auto": bergantian halus antara Fog dan Waves selama tab aktif.
  useEffect(() => {
    if (!enabled || vantaMode !== "auto") return;

    let swapTimer: number | null = null;
    const interval = window.setInterval(() => {
      if (document.hidden) return;
      setCanvasVisible(false);
      swapTimer = window.setTimeout(() => {
        setAutoEffect((prev) => (prev === "fog" ? "waves" : "fog"));
      }, FADE_SWAP_MS);
    }, AUTO_SWITCH_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
      if (swapTimer !== null) window.clearTimeout(swapTimer);
    };
  }, [enabled, vantaMode]);

  useEffect(() => {
    const destroyCurrent = () => {
      if (effectRef.current) {
        try {
          effectRef.current.destroy();
        } catch {
          /* ignore WebGL cleanup errors */
        }
        effectRef.current = null;
      }
    };

    if (!enabled) {
      setCanvasVisible(false);
      destroyCurrent();
      return;
    }

    let cancelled = false;
    setCanvasVisible(false);

    const mountEffect = async () => {
      try {
        const el = containerRef.current;
        if (!el) return;

        const THREE = await import("three");
        const vantaMod =
          activeEffect === "fog"
            ? await import("vanta/dist/vanta.fog.min")
            : await import("vanta/dist/vanta.waves.min");

        if (cancelled || !containerRef.current) return;

        destroyCurrent();

        const factory = (vantaMod.default ?? vantaMod) as (
          options: Record<string, unknown>,
        ) => VantaInstance;

        effectRef.current = factory({
          el: containerRef.current,
          THREE,
          mouseControls: true,
          touchControls: false,
          gyroControls: false,
          minHeight: 200,
          minWidth: 200,
          scale: 1.0,
          scaleMobile: 1.0,
          ...getEffectOptions(activeEffect, isLight),
        });

        window.requestAnimationFrame(() => {
          if (!cancelled) setCanvasVisible(true);
        });
      } catch {
        // Jika WebGL tidak tersedia di perangkat, fallback diam-diam ke background CSS biasa.
        if (!cancelled) setCanvasVisible(false);
      }
    };

    void mountEffect();

    return () => {
      cancelled = true;
      destroyCurrent();
    };
  }, [enabled, activeEffect, isLight]);

  if (!enabled) return null;

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={cn(
        "fixed inset-0 pointer-events-none overflow-hidden transition-opacity duration-700",
        UI_LAYERS.ambientBg,
        canvasVisible ? (isLight ? "opacity-75" : "opacity-85") : "opacity-0",
      )}
    />
  );
}
