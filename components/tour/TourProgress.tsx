"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { ProgressChart } from "@/components/athlete/ProgressChart";
import { YearHeatmap } from "@/components/athlete/YearHeatmap";
import { COLUMN_FADE_MS, DRAW_MS, LABELS_FADE_MS, TOTAL_MS, columnDelay, countAt } from "@/lib/tour-motion";
import type { TourProgressData } from "@/lib/tour-live";

/**
 * The tour's strength and history screen, live: the real Progress chart and heatmap with the sample athlete's data.
 * When it scrolls into view, once: the strength line draws left to right (its dots appear as the line reaches them), "+33%"
 * counts up with it, the deload labels fade in after, the heatmap fills column by column, and "81 sessions" counts up.
 * prefers-reduced-motion: everything is in its final state at once. Nothing moves the layout: the numbers' width is
 * reserved, and the chart and heatmap have their final size from the start.
 */
type Phase = "idle" | "play" | "done";

const CSS = `
.tour-live .tour-reveal{clip-path:inset(0 100% 0 0)}
.tour-live[data-phase="play"] .tour-reveal{clip-path:inset(0 0 0 0);transition:clip-path ${DRAW_MS}ms linear}
.tour-live[data-phase="done"] .tour-reveal{clip-path:none}
.tour-live .tour-reveal .recharts-line-dots text{opacity:0}
.tour-live[data-labels="1"] .tour-reveal .recharts-line-dots text{opacity:1;transition:opacity ${LABELS_FADE_MS}ms ease}
.tour-live .tour-heat .select-none>div{opacity:0}
.tour-live[data-phase="play"] .tour-heat .select-none>div{animation:tour-col ${COLUMN_FADE_MS}ms ease-out both;animation-delay:var(--d,0ms)}
.tour-live[data-phase="done"] .tour-heat .select-none>div{opacity:1}
@keyframes tour-col{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){
.tour-live .tour-reveal{clip-path:none!important;transition:none!important}
.tour-live .tour-reveal .recharts-line-dots text{opacity:1!important;transition:none!important}
.tour-live .tour-heat .select-none>div{opacity:1!important;animation:none!important}
}`;

/** A number that counts up while `phase` is "play", is 0 before, and is final after. The final value is laid out (hidden) so the width never changes. */
function Count({ to, phase, prefix = "", suffix = "", className }: { to: number; phase: Phase; prefix?: string; suffix?: string; className?: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (phase === "idle") return setN(0);
    if (phase === "done") return setN(to);
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      setN(countAt(to, now - t0));
      if (now - t0 < DRAW_MS) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [phase, to]);
  return (
    <span className={`relative inline-grid tabular-nums ${className ?? ""}`}>
      <span aria-hidden className="invisible col-start-1 row-start-1">{prefix}{to}{suffix}</span>
      <span className="col-start-1 row-start-1" aria-label={`${prefix}${to}${suffix}`}>{prefix}{n}{suffix}</span>
    </span>
  );
}

export function TourProgress({ data }: { data: TourProgressData }) {
  const root = useRef<HTMLDivElement>(null);
  const heat = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [labels, setLabels] = useState(false);
  const played = useRef(false);

  // The heatmap's columns get their start times, in order, once they are drawn (only the ones on screen count).
  useEffect(() => {
    const cols = Array.from(heat.current?.querySelectorAll<HTMLElement>(".select-none > div") ?? []).filter((c) => c.offsetParent !== null || getComputedStyle(c).display !== "none");
    cols.forEach((c, i) => c.style.setProperty("--d", `${columnDelay(i, cols.length)}ms`));
  }, []);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      played.current = true;
      setPhase("done");
      setLabels(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (played.current || !entries.some((e) => e.isIntersecting)) return;
        played.current = true; // once: scrolling away and back does nothing
        io.disconnect();
        setPhase("play");
        window.setTimeout(() => setLabels(true), DRAW_MS);
        window.setTimeout(() => setPhase("done"), TOTAL_MS + 100);
      },
      { threshold: 0.5 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const label = "text-[13px] font-semibold uppercase tracking-[0.1em] text-ink-mute";
  return (
    <div ref={root} className="tour-live h-[945px] w-[390px] bg-bone px-5 pt-6 text-ink" data-phase={phase} data-labels={labels ? "1" : "0"}>
      <style>{CSS}</style>
      <div className="flex items-baseline justify-between">
        <p className={label}>Strength</p>
        <p className="flex items-center gap-1 text-[15px] font-medium text-ink-soft">
          {data.lift} <ChevronDown aria-hidden className="h-4 w-4" />
        </p>
      </div>
      <p className="mt-6 flex items-baseline gap-2">
        <Count to={data.pct} phase={phase} prefix="+" suffix="%" className="text-[56px] font-semibold leading-none tracking-[-0.04em] text-signal" />
        <span className="text-[15px] font-medium text-ink-mute">{data.label}</span>
      </p>
      {data.subtitle && <p className="mt-2 text-[15px] text-ink-soft">{data.subtitle}</p>}
      <div className="tour-reveal mt-6" style={{ height: 200 }}>
        <ProgressChart series={data.series} metric="e1rm" loaded height={200} legend={false} animate={false} chartKey="tour" />
      </div>
      <p className={`${label} mt-16`}>History</p>
      <p className="mt-6 flex items-baseline gap-2">
        <Count to={data.sessions} phase={phase} className="text-[56px] font-semibold leading-none tracking-[-0.04em] text-ink" />
        <span className="text-[15px] font-medium text-ink-mute">sessions</span>
      </p>
      <div ref={heat} className="tour-heat mt-6">
        <YearHeatmap byDay={data.byDay} today={data.today} summary={data.summary} phone />
      </div>
    </div>
  );
}
