import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { elapsedMs, formatElapsed } from "./elapsed";
import { byWeek, type SwitchRow } from "@/components/athlete/DifferentWorkout";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
describe("running time comes from the stored start, never a counter", () => {
  const start = "2026-12-02T14:00:00.000Z";
  const t0 = Date.parse(start);
  it("is now minus the start, so a locked phone catches up on the first look", () => {
    expect(elapsedMs(start, t0)).toBe(0);
    expect(elapsedMs(start, t0 + 13 * 60_000)).toBe(13 * 60_000);
    expect(elapsedMs(start, t0 + 32 * 60_000 + 5_000)).toBe(32 * 60_000 + 5_000); // the watch said 32 min
  });
  it("is 0 before the start, with no start, or with junk", () => {
    expect(elapsedMs(start, t0 - 5000)).toBe(0);
    expect(elapsedMs(null, t0)).toBe(0);
    expect(elapsedMs(undefined, t0)).toBe(0);
    expect(elapsedMs("not a date", t0)).toBe(0);
  });
  it("reads m:ss, then h:mm:ss from an hour", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(59_999)).toBe("0:59");
    expect(formatElapsed(13 * 60_000 + 42_000)).toBe("13:42");
    expect(formatElapsed(32 * 60_000)).toBe("32:00");
    expect(formatElapsed(3600_000 + 2 * 60_000 + 5_000)).toBe("1:02:05");
    expect(formatElapsed(-5)).toBe("0:00");
  });
  it("the clock hook holds Date.now(), never a count of ticks, and refreshes the moment the app comes back", () => {
    const h = read("hooks/use-now.ts");
    expect(h).toContain("setNow(Date.now())");
    expect(h).not.toMatch(/setNow\(\(?\w*\)? *=> *\w+ *\+ *1/);
    for (const ev of ["visibilitychange", '"focus"', '"pageshow"', '"online"']) expect(h).toContain(ev);
  });
  it("the Resume button shows now - startedAt", () => {
    const t = read("components/athlete/TodayHero.tsx");
    expect(t).toContain("elapsedMs(startedAt, now)");
    expect(t).toContain("Resume");
  });
});

describe("the switch sheet's rows", () => {
  const row = (id: string, week: number): SwitchRow => ({ id, week, dayLabel: "Day 1", name: id, drawnDay: "2026-12-03", isUpNext: false, lighterWeek: false, unfinished: false, href: `/workouts/${id}` });
  it("group by plan week in the order given", () => {
    const g = byWeek([row("a", 5), row("b", 5), row("c", 6)]);
    expect(g.map((x) => [x.week, x.rows.map((r) => r.id)])).toEqual([[5, ["a", "b"]], [6, ["c"]]]);
    expect(byWeek([])).toEqual([]);
  });
  it("each row is a link, and nothing in the sheet saves or fetches", () => {
    const s = read("components/athlete/DifferentWorkout.tsx");
    expect(s).toContain("href={r.href}");
    expect(s).not.toMatch(/fetch\(|prisma|from "@\/lib\/actions/);
  });
});
