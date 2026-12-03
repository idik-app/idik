"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type { LottieLightProps } from "lottie-react";
import { cn } from "@/lib/utils";

const LottieLight = dynamic<LottieLightProps>(
  () => import("lottie-react").then((m) => m.LottieLight),
  { ssr: false },
);

type Variant = "check" | "pulse";
type Tone = "indigo" | "cyan";

const TONE_RGB: Record<Tone, [number, number, number]> = {
  indigo: [0.263, 0.22, 0.792],
  cyan: [0.133, 0.827, 0.933],
};

function buildCheckAnimation(rgb: [number, number, number]) {
  const [r, g, b] = rgb;
  return {
    v: "5.7.4",
    fr: 60,
    ip: 0,
    op: 38,
    w: 48,
    h: 48,
    nm: "selection-check",
    ddd: 0,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: "CheckStroke",
        sr: 1,
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [24, 24, 0] },
          a: { a: 0, k: [24, 24, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
        ao: 0,
        shapes: [
          {
            ty: "gr",
            nm: "CheckGroup",
            it: [
              {
                ty: "sh",
                nm: "CheckPath",
                ks: {
                  a: 0,
                  k: {
                    i: [
                      [0, 0],
                      [0, 0],
                      [0, 0],
                    ],
                    o: [
                      [0, 0],
                      [0, 0],
                      [0, 0],
                    ],
                    v: [
                      [14, 25],
                      [21, 32],
                      [35, 17],
                    ],
                    c: false,
                  },
                },
              },
              {
                ty: "tm",
                nm: "Trim",
                s: { a: 0, k: 0 },
                e: {
                  a: 1,
                  k: [
                    {
                      t: 6,
                      s: [0],
                      i: { x: [0.2], y: [1] },
                      o: { x: [0.4], y: [0] },
                    },
                    { t: 28, s: [100] },
                  ],
                },
                o: { a: 0, k: 0 },
                m: 1,
              },
              {
                ty: "st",
                nm: "Stroke",
                c: { a: 0, k: [r, g, b, 1] },
                o: { a: 0, k: 100 },
                w: { a: 0, k: 5.5 },
                lc: 2,
                lj: 2,
              },
              {
                ty: "tr",
                p: { a: 0, k: [0, 0] },
                a: { a: 0, k: [0, 0] },
                s: { a: 0, k: [100, 100] },
                r: { a: 0, k: 0 },
                o: { a: 0, k: 100 },
              },
            ],
          },
        ],
        ip: 0,
        op: 38,
        st: 0,
        bm: 0,
      },
      {
        ddd: 0,
        ind: 2,
        ty: 4,
        nm: "Ring",
        sr: 1,
        ks: {
          o: {
            a: 1,
            k: [
              {
                t: 0,
                s: [0],
                i: { x: [0.2], y: [1] },
                o: { x: [0.4], y: [0] },
              },
              { t: 14, s: [100] },
            ],
          },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [24, 24, 0] },
          a: { a: 0, k: [24, 24, 0] },
          s: {
            a: 1,
            k: [
              {
                t: 0,
                s: [68, 68, 100],
                i: { x: [0.2, 0.2, 0.2], y: [1, 1, 1] },
                o: { x: [0.4, 0.4, 0.4], y: [0, 0, 0] },
              },
              {
                t: 18,
                s: [106, 106, 100],
                i: { x: [0.3, 0.3, 0.3], y: [1, 1, 1] },
                o: { x: [0.4, 0.4, 0.4], y: [0, 0, 0] },
              },
              { t: 30, s: [100, 100, 100] },
            ],
          },
        },
        ao: 0,
        shapes: [
          {
            ty: "gr",
            nm: "RingGroup",
            it: [
              {
                ty: "el",
                nm: "Circle",
                p: { a: 0, k: [24, 24] },
                s: { a: 0, k: [36, 36] },
              },
              {
                ty: "st",
                nm: "RingStroke",
                c: { a: 0, k: [r, g, b, 1] },
                o: { a: 0, k: 75 },
                w: { a: 0, k: 3.5 },
                lc: 2,
                lj: 2,
              },
              {
                ty: "tr",
                p: { a: 0, k: [0, 0] },
                a: { a: 0, k: [0, 0] },
                s: { a: 0, k: [100, 100] },
                r: { a: 0, k: 0 },
                o: { a: 0, k: 100 },
              },
            ],
          },
        ],
        ip: 0,
        op: 38,
        st: 0,
        bm: 0,
      },
    ],
  };
}

function buildPulseAnimation(rgb: [number, number, number]) {
  const [r, g, b] = rgb;
  return {
    v: "5.7.4",
    fr: 60,
    ip: 0,
    op: 48,
    w: 48,
    h: 48,
    nm: "selection-pulse",
    ddd: 0,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: "Ripple",
        sr: 1,
        ks: {
          o: {
            a: 1,
            k: [
              {
                t: 0,
                s: [80],
                i: { x: [0.2], y: [1] },
                o: { x: [0.4], y: [0] },
              },
              { t: 42, s: [0] },
            ],
          },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [24, 24, 0] },
          a: { a: 0, k: [24, 24, 0] },
          s: {
            a: 1,
            k: [
              {
                t: 0,
                s: [40, 40, 100],
                i: { x: [0.2, 0.2, 0.2], y: [1, 1, 1] },
                o: { x: [0.4, 0.4, 0.4], y: [0, 0, 0] },
              },
              { t: 42, s: [115, 115, 100] },
            ],
          },
        },
        ao: 0,
        shapes: [
          {
            ty: "gr",
            nm: "RippleGroup",
            it: [
              {
                ty: "el",
                nm: "OuterCircle",
                p: { a: 0, k: [24, 24] },
                s: { a: 0, k: [34, 34] },
              },
              {
                ty: "st",
                nm: "OuterStroke",
                c: { a: 0, k: [r, g, b, 1] },
                o: { a: 0, k: 95 },
                w: { a: 0, k: 4.5 },
                lc: 2,
                lj: 2,
              },
              {
                ty: "tr",
                p: { a: 0, k: [0, 0] },
                a: { a: 0, k: [0, 0] },
                s: { a: 0, k: [100, 100] },
                r: { a: 0, k: 0 },
                o: { a: 0, k: 100 },
              },
            ],
          },
        ],
        ip: 0,
        op: 48,
        st: 0,
        bm: 0,
      },
      {
        ddd: 0,
        ind: 2,
        ty: 4,
        nm: "CoreDot",
        sr: 1,
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [24, 24, 0] },
          a: { a: 0, k: [24, 24, 0] },
          s: {
            a: 1,
            k: [
              {
                t: 0,
                s: [70, 70, 100],
                i: { x: [0.2, 0.2, 0.2], y: [1, 1, 1] },
                o: { x: [0.4, 0.4, 0.4], y: [0, 0, 0] },
              },
              { t: 16, s: [100, 100, 100] },
            ],
          },
        },
        ao: 0,
        shapes: [
          {
            ty: "gr",
            nm: "DotGroup",
            it: [
              {
                ty: "el",
                nm: "Core",
                p: { a: 0, k: [24, 24] },
                s: { a: 0, k: [16, 16] },
              },
              {
                ty: "fl",
                nm: "Fill",
                c: { a: 0, k: [r, g, b, 1] },
                o: { a: 0, k: 100 },
              },
              {
                ty: "tr",
                p: { a: 0, k: [0, 0] },
                a: { a: 0, k: [0, 0] },
                s: { a: 0, k: [100, 100] },
                r: { a: 0, k: 0 },
                o: { a: 0, k: 100 },
              },
            ],
          },
        ],
        ip: 0,
        op: 48,
        st: 0,
        bm: 0,
      },
    ],
  };
}

type Props = {
  active: boolean;
  variant?: Variant;
  tone?: Tone;
  size?: number;
  className?: string;
};

export default function SelectionLottieBadge({
  active,
  variant = "check",
  tone = "indigo",
  size = 16,
  className,
}: Props) {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setPrefersReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const animationData = useMemo(() => {
    const rgb = TONE_RGB[tone];
    return variant === "pulse"
      ? buildPulseAnimation(rgb)
      : buildCheckAnimation(rgb);
  }, [variant, tone, active]);

  if (!active) return null;

  if (prefersReducedMotion) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-block shrink-0 rounded-full",
          tone === "cyan" ? "bg-cyan-400" : "bg-indigo-600",
          className,
        )}
        style={{ width: Math.max(6, size * 0.45), height: Math.max(6, size * 0.45) }}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <LottieLight
        src={animationData}
        loop={variant === "pulse"}
        speed={variant === "pulse" ? 0.8 : 0.85}
        autoplay
        style={{ width: size, height: size }}
      />
    </span>
  );
}
