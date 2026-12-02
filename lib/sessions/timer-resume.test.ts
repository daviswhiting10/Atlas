/**
 * Davis's items 1 and 2 (timer and resume): the running time and the saved length come from the session's stored start;
 * opening the logger again lands on the set he was on; a tick for a set added on the phone survives a reload.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { elapsedMs, formatElapsed } from "@/lib/athlete/elapsed";
import { STARTED_AT, STARTED_AT_SELECT, finishMinutes, minutesBetween, startedAtOf } from "./started-at";
import { firstUndone } from "./flow";
import { growTo, pendingKey } from "./pending";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

const START = "2026-12-02T14:00:00.000Z";
const t0 = Date.parse(START);
const MIN = 60_000;

describe("one stored start", () => {
  it("is the session row's createdAt today, named in one place", () => {
    expect(STARTED_AT).toBe("createdAt");
    expect(STARTED_AT_SELECT).toEqual({ createdAt: true });
    expect(startedAtOf({ createdAt: new Date(START) }).toISOString()).toBe(START);
  });
  it("nothing else in the app names the column for a session's start", () => {
    // The loaders and actions read it through STARTED_AT_SELECT / startedAtOf, so a real startedAt column is a one-line swap.
    for (const f of ["lib/actions/athlete.ts", "lib/athlete/data.ts", "lib/plan/overview.ts", "lib/sessions/in-progress.ts"]) {
      const src = read(f);
      expect(src, f).toContain("STARTED_AT");
      expect(src, f).toContain("startedAtOf(");
    }
  });
});

describe("the logger's clock and the saved length", () => {
  it("elapsed is now minus the stored start: twenty minutes locked shows twenty more minutes", () => {
    expect(formatElapsed(elapsedMs(START, t0 + 13 * MIN))).toBe("13:00");
    expect(formatElapsed(elapsedMs(START, t0 + 32 * MIN + 7_000))).toBe("32:07");
  });
  it("is unchanged by a remount: it depends on the start and the time only, never on when the screen opened", () => {
    const openedAt = [t0 + 1 * MIN, t0 + 25 * MIN]; // first open, then the page reloaded by iOS
    const at = t0 + 30 * MIN;
    expect(new Set(openedAt.map(() => elapsedMs(START, at))).size).toBe(1);
  });
  it("no start yet (nothing saved): no clock, and 0 minutes from the phone", () => {
    expect(elapsedMs(null, t0)).toBe(0);
    const src = read("components/athlete/WorkoutLogger.tsx");
    expect(src).toContain("const elapsed = startedAt ? formatElapsed(elapsedMs(startedAt, now)) : null;");
    expect(src).toContain("const minutesAt = () => (startedAtRef.current ? minutesBetween(startedAtRef.current, tap) : 0);");
  });
  it("finish minutes: from the stored start to the tap, at least 1", () => {
    expect(minutesBetween(START, t0 + 32 * MIN + 20_000)).toBe(32);
    expect(minutesBetween(START, t0 + 32 * MIN + 40_000)).toBe(33);
    expect(minutesBetween(START, t0 + 10_000)).toBe(1);
    expect(minutesBetween(new Date(START), t0 + 45 * MIN)).toBe(45);
  });
  it("the per-mount clock is gone: the logger reads the start from the page and from each save", () => {
    const src = read("components/athlete/WorkoutLogger.tsx");
    expect(src).not.toContain("useRef(Date.now())");
    expect(src).not.toContain("startedAt.current");
    expect(src).toContain("useState<string | null>(data.startedAt ?? null)");
    expect(src).toContain("if (res.startedAt && res.startedAt !== startedAtRef.current) setStartedAt(res.startedAt);");
    // The rest countdown and the running time share one clock that catches up when the app comes back (hooks/use-now).
    expect(src).toContain("const now = useNow(true);");
    expect(src).not.toContain("setInterval(() => setNow(Date.now()), 500)");
  });
});

describe("the server's check on the length it stores", () => {
  const start = new Date(START);
  it("keeps the phone's minutes (a finish queued offline keeps its real end)", () => {
    expect(finishMinutes(42, start, new Date(t0 + 5 * 60 * MIN))).toBe(42);
  });
  it("never more than the time since the stored start by the server's clock (a phone clock running fast)", () => {
    expect(finishMinutes(95, start, new Date(t0 + 40 * MIN))).toBe(40);
  });
  it("nothing sent, zero or junk: the server counts from the stored start to now", () => {
    expect(finishMinutes(undefined, start, new Date(t0 + 37 * MIN))).toBe(37);
    expect(finishMinutes(0, start, new Date(t0 + 37 * MIN))).toBe(37);
    expect(finishMinutes(Number.NaN, start, new Date(t0 + 37 * MIN))).toBe(37);
  });
  it("never under a minute, never over the cap", () => {
    expect(finishMinutes(0.2, start, new Date(t0 + 37 * MIN))).toBe(1);
    expect(finishMinutes(undefined, start, new Date(t0 + 20 * 60 * MIN))).toBe(600);
    expect(finishMinutes(900, start, new Date(t0 + 20 * 60 * MIN))).toBe(600);
  });
});

describe("where the logger opens: the first set not done, in the session's own order", () => {
  const ex = (id: string, ...done: boolean[]) => ({ id, done });
  it("in plan order: the first exercise with a set left, at that set", () => {
    expect(firstUndone([[ex("bench", true, true, true)], [ex("row", true, false, false)], [ex("squat", false)]])).toEqual({ id: "row", setNumber: 2 });
  });
  it("respects the athlete's reordering: the groups come in the order on screen", () => {
    // They moved squat to the top and did two sets of it.
    expect(firstUndone([[ex("squat", true, true, false)], [ex("bench", false, false)], [ex("row", false)]])).toEqual({ id: "squat", setNumber: 3 });
  });
  it("with the ticks kept on the phone put back first: 3 sets ticked opens at set 4", () => {
    // The server had sets 1 and 2; set 3's tick was still on the phone when the page reloaded.
    const server = [true, true, false, false, false];
    const pending = { [pendingKey("bench", 3)]: true };
    const withPending = server.map((d, i) => pending[pendingKey("bench", i + 1)] ?? d);
    expect(firstUndone([[ex("bench", ...withPending)]])).toEqual({ id: "bench", setNumber: 4 });
  });
  it("a superset goes round by set number", () => {
    expect(firstUndone([[ex("1A", true, true, false), ex("1B", true, false, false)]])).toEqual({ id: "1B", setNumber: 2 });
    expect(firstUndone([[ex("1A", true, true, false), ex("1B", true, true, false)]])).toEqual({ id: "1A", setNumber: 3 });
    // 1B has a set more than 1A.
    expect(firstUndone([[ex("1A", true, true), ex("1B", true, true, false)]])).toEqual({ id: "1B", setNumber: 3 });
  });
  it("all done: nowhere to go", () => {
    expect(firstUndone([[ex("a", true)], [ex("b", true, true)]])).toBeNull();
    expect(firstUndone([])).toBeNull();
  });
  it("the logger works it out from what is on screen, once the server's sets and the kept ticks are in", () => {
    const src = read("components/athlete/WorkoutLogger.tsx");
    const mount = src.slice(src.indexOf("    const t = setTimeout(() => {"), src.indexOf("    const online = () => onOnline.current();"));
    expect(mount.indexOf("resendPending();")).toBeLessThan(mount.indexOf("land();"));
    expect(src).toContain("const target = firstUndone(groups);");
    expect(src).toContain("for (const b of blocks)");
  });
});

describe("a tick for a set added on the phone survives a reload", () => {
  const set = (n: number, done = true) => ({ setNumber: n, weight: 135, reps: 8, done, setLogId: done ? `s${n}` : null, implements: null });
  it("the list grows to the pending set the way Add set grows it, and nothing else changes", () => {
    const list = [set(1), set(2), set(3), set(4)];
    const grown = growTo(list, 5, { reps: 10, implements: null });
    expect(grown.slice(0, 4)).toEqual(list);
    expect(grown[4]).toEqual({ setNumber: 5, weight: 135, reps: 8, done: false, setLogId: null, implements: null });
  });
  it("a gap is filled in order (sets 5 and 6 added, only 6's tick kept)", () => {
    expect(growTo([set(1)], 3, { reps: 10, implements: null }).map((s) => s.setNumber)).toEqual([1, 2, 3]);
  });
  it("an empty list starts from the exercise's own reps; a list long enough is left alone", () => {
    expect(growTo([], 1, { reps: 10, implements: 2 })).toEqual([{ setNumber: 1, weight: null, reps: 10, done: false, setLogId: null, implements: 2 }]);
    const list = [set(1), set(2)];
    expect(growTo(list, 2, { reps: 10, implements: null })).toBe(list);
  });
  it("the logger grows the list before it resends, instead of skipping the tick", () => {
    const src = read("components/athlete/WorkoutLogger.tsx");
    const fn = src.slice(src.indexOf("  function resendPending() {"), src.indexOf("  const summaryRef = useRef(false);"));
    expect(fn).toContain("if (setNumber > list.length) {");
    expect(fn).toContain("list = growTo(list, setNumber,");
    expect(fn).toContain("persist(aweId, setNumber);");
    expect(fn).not.toContain("if (!list || !s) continue;");
    // Add set uses the same growth.
    expect(src).toContain("growTo(list, list.length + 1, { reps: ex.repMin, implements: ex.implements })");
  });
});
