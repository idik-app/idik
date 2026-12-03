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

type VantaFactory = (options: Record<string, unknown>) => VantaInstance;

const AUTO_SWITCH_INTERVAL_MS = 60_000;
const FADE_SWAP_MS = 320;

function unwrapVantaFactory(mod: unknown): VantaFactory | null {
  if (typeof mod === "function") return mod as VantaFactory;
  if (mod && typeof mod === "object") {
    const d1 = (mod as { default?: unknown }).default;
    if (typeof d1 === "function") return d1 as VantaFactory;
    if (d1 && typeof d1 === "object") {
      const d2 = (d1 as { default?: unknown }).default;
      if (typeof d2 === "function") return d2 as VantaFactory;
    }
  }
  return null;
}

function getEffectOptions(
  effect: ActiveEffect,
  isLight: boolean,
): Record<string, unknown> {
  if (effect === "fog") {
    return isLight
      ? {
          highlightColor: 0xf8fafc,
          midtoneColor: 0xbae6fd,
          lowlightColor: 0x7dd3fc,
          baseColor: 0xe2e8f0,
          blurFactor: 0.58,
          speed: 1.0,
          zoom: 1.05,
        }
      : {
          highlightColor: 0x0e7490,
          midtoneColor: 0x164e63,
          lowlightColor: 0x0a1e30,
          baseColor: 0x081320,
          blurFactor: 0.6,
          speed: 1.1,
          zoom: 1.0,
        };
  }

  return isLight
    ? {
        color: 0x7aa4c4,
        shininess: 28,
        waveHeight: 15,
        waveSpeed: 0.52,
        zoom: 0.85,
      }
    : {
        color: 0x0e344d,
        shininess: 32,
        waveHeight: 16,
        waveSpeed: 0.55,
        zoom: 0.85,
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
        // Vanta UMD membaca window.THREE saat modul dievaluasi pertama kali.
        (window as unknown as { THREE?: typeof THREE }).THREE = THREE;

        const vantaMod =
          activeEffect === "fog"
            ? await import("vanta/dist/vanta.fog.min")
            : await import("vanta/dist/vanta.waves.min");

        if (cancelled || !containerRef.current) return;

        const factory = unwrapVantaFactory(vantaMod);
        if (!factory) return;

        destroyCurrent();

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
      } catch (err) {
        if (process.env.NODE_ENV !== "production") {
          console.warn("[VantaGlobalBackground] gagal memuat efek Vanta:", err);
        }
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
        canvasVisible ? "opacity-100" : "opacity-0",
      )}
    />
  );
}
