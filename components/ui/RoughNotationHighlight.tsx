"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type RoughNotationType =
  | "underline"
  | "box"
  | "circle"
  | "highlight"
  | "strike-through"
  | "crossed-off"
  | "bracket";

type Props = {
  children: ReactNode;
  show: boolean;
  type?: RoughNotationType;
  color?: string;
  strokeWidth?: number;
  padding?: number | [number, number] | [number, number, number, number];
  animationDuration?: number;
  iterations?: number;
  /** Faktor CSS zoom dari container induk (mis. 1.1 untuk 110%) agar posisi SVG tetap presisi. */
  zoomScale?: number;
  className?: string;
};

export default function RoughNotationHighlight({
  children,
  show,
  type = "underline",
  color = "#4338ca",
  strokeWidth = 2,
  padding = 2,
  animationDuration = 420,
  iterations = 1,
  zoomScale = 1,
  className,
}: Props) {
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const targetRef = useRef<HTMLSpanElement | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setPrefersReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const el = targetRef.current;
    if (!el || !show) return;

    let cancelled = false;
    let cleanup: (() => void) | null = null;

    // Tunggu sebentar agar transisi/spring buka drawer selesai sebelum menghitung bounding rect SVG.
    const startTimer = window.setTimeout(() => {
      void (async () => {
        const { annotate } = await import("rough-notation");
        if (cancelled || !targetRef.current) return;

        const annotation = annotate(targetRef.current, {
          type,
          color,
          strokeWidth,
          padding,
          iterations,
          animate: !prefersReducedMotion,
          animationDuration: prefersReducedMotion ? 0 : animationDuration,
        });

        annotation.show();

        // Kompensasi CSS `zoom` pada container induk (seperti drawer zoom) agar ukuran SVG tidak dobel-skala.
        if (zoomScale !== 1 && wrapperRef.current) {
          const svg = wrapperRef.current.querySelector<SVGSVGElement>(
            ":scope > svg.rough-annotation",
          );
          if (svg) {
            svg.style.transformOrigin = "top left";
            svg.style.transform = `scale(${1 / zoomScale})`;
          }
        }

        cleanup = () => {
          try {
            annotation.remove();
          } catch {
            /* ignore */
          }
        };
      })();
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      cleanup?.();
    };
  }, [
    show,
    type,
    color,
    strokeWidth,
    padding,
    animationDuration,
    iterations,
    zoomScale,
    prefersReducedMotion,
  ]);

  return (
    <span ref={wrapperRef} className={cn("relative inline-block", className)}>
      <span ref={targetRef} className="relative z-[1] inline-block">
        {children}
      </span>
    </span>
  );
}
