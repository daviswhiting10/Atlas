import { describe, expect, it } from "vitest";
import { COLUMN_FADE_MS, DRAW_MS, HEAT_MS, TOTAL_MS, columnDelay, countAt } from "./tour-motion";

describe("the tour's live screen timing", () => {
  it("counts from 0 up to the target over the draw time, and stays there", () => {
    expect(countAt(33, 0)).toBe(0);
    expect(countAt(33, DRAW_MS / 2)).toBe(17);
    expect(countAt(33, DRAW_MS)).toBe(33);
    expect(countAt(81, DRAW_MS * 3)).toBe(81);
    expect(countAt(81, -5)).toBe(0);
  });
  it("never overshoots or goes backwards", () => {
    let last = 0;
    for (let t = 0; t <= DRAW_MS + 100; t += 16) {
      const v = countAt(81, t);
      expect(v).toBeGreaterThanOrEqual(last);
      expect(v).toBeLessThanOrEqual(81);
      last = v;
    }
  });
  it("the columns start in order and the last finishes by HEAT_MS", () => {
    const n = 13;
    const d = Array.from({ length: n }, (_, i) => columnDelay(i, n));
    expect(d[0]).toBe(0);
    expect([...d].sort((a, b) => a - b)).toEqual(d);
    expect(d[n - 1] + COLUMN_FADE_MS).toBe(HEAT_MS);
    expect(columnDelay(0, 1)).toBe(0);
  });
  it("about 1.2 s for the line and about 1 s for the heatmap", () => {
    expect(DRAW_MS).toBe(1200);
    expect(HEAT_MS).toBe(1000);
    expect(TOTAL_MS).toBeGreaterThanOrEqual(DRAW_MS);
  });
});

import { readFileSync } from "node:fs";
describe("the live screen", () => {
  const r = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  it("uses the real chart and heatmap, with the sample athlete's data", () => {
    const t = r("components/tour/TourProgress.tsx");
    expect(t).toContain('from "@/components/athlete/ProgressChart"');
    expect(t).toContain('from "@/components/athlete/YearHeatmap"');
    expect(r("lib/tour-live.ts")).toContain("DEMO_PROGRESS");
  });
  it("plays once, respects reduced motion, and reserves the numbers' width", () => {
    const t = r("components/tour/TourProgress.tsx");
    expect(t).toContain("played.current = true; // once");
    expect(t).toContain("prefers-reduced-motion: reduce");
    expect(t).toContain('className="invisible col-start-1 row-start-1"');
  });
  it("the chart code loads only when the screen is near, and the real components only gained optional props", () => {
    expect(r("components/tour/TourLive.tsx")).toContain("dynamic(");
    expect(r("components/tour/TourLive.tsx")).toContain('rootMargin: "900px 0px"');
    expect(r("components/athlete/ProgressChart.tsx")).toContain("animate = true");
    expect(r("components/athlete/YearHeatmap.tsx")).toContain("phone = false");
  });
});
