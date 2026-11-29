"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { TourProgressData } from "@/lib/tour-live";

const TourProgress = dynamic(() => import("./TourProgress").then((m) => m.TourProgress), { ssr: false });

/** The size the screen is laid out at (a phone), then scaled to fit its frame: the real components, drawn at phone width on any window. */
const W = 390;
const H = 945;

/**
 * The frame for the tour's live Progress screen. The chart code (recharts) is loaded only when the frame is near the
 * window, so the first screen stays light. The frame's size is fixed by its classes from the start (no shift when it fills in).
 * Without scripts the screenshot is shown instead.
 */
export function TourLive({ data, fallbackSrc, className }: { data: TourProgressData; fallbackSrc: string; className?: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [k, setK] = useState(0);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && (setNear(true), io.disconnect()), { rootMargin: "900px 0px" });
    io.observe(el);
    const ro = new ResizeObserver(() => setK(el.clientHeight / H));
    ro.observe(el);
    setK(el.clientHeight / H);
    return () => {
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  return (
    <div ref={frame} role="img" aria-label="Bench Press up 33% in estimated one-rep max, the chart drawing in, and a heatmap of every training day filling in" className={cn("relative aspect-[390/945] overflow-hidden rounded-[26px] border border-line-strong bg-bone shadow-2xl", className)}>
      <noscript>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={fallbackSrc} alt="" className="absolute inset-0 h-full w-full object-cover" />
      </noscript>
      <div aria-hidden style={{ width: W, height: H, transform: `scale(${k})`, transformOrigin: "top left", visibility: k > 0 ? "visible" : "hidden" }}>
        {near && <TourProgress data={data} />}
      </div>
    </div>
  );
}
