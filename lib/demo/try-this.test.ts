import { describe, expect, it } from "vitest";
import { DEMO_PLAN } from "@/lib/demo/sample";
import { demoStore } from "./store";
import { EMPTY, STORAGE_KEY, TRY_STEPS, allDone, arrivalTick, DEMO_WORKOUT_HREF, load, reset, save, tick } from "./try-this";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("Try this", () => {
  it("five lines in this order", () => {
    expect(TRY_STEPS.map((t) => t.label)).toEqual(["Log a set", "Finish the workout", "Open Progress", "Open Plan", "See the coach view"]);
  });
  it("the workout lines open the sample workout that is up next on the demo Today", () => {
    expect(DEMO_WORKOUT_HREF).toBe(`/demo/workouts/${DEMO_PLAN.nextUp!.id}`);
    expect(TRY_STEPS[2].href).toBe("/demo/progress");
    expect(TRY_STEPS[3].href).toBe("/demo/plan");
    expect(TRY_STEPS[4].href).toBeNull();
  });
  it("ticks once, in any order; all five means done", () => {
    let s = tick(tick(EMPTY, "plan"), "plan");
    expect(s.done).toEqual(["plan"]);
    for (const t of TRY_STEPS) s = tick(s, t.id);
    expect(allDone(s)).toBe(true);
    expect(allDone(tick(EMPTY, "set"))).toBe(false);
  });
  it("arriving on Progress or Plan (or under them) ticks; other pages don't", () => {
    expect(arrivalTick("/demo/progress")).toBe("progress");
    expect(arrivalTick("/demo/plan")).toBe("plan");
    expect(arrivalTick("/demo/plan/week")).toBe("plan");
    expect(arrivalTick("/demo")).toBeNull();
    expect(arrivalTick("/demo/planet")).toBeNull();
  });
  it("a reset clears the ticks and keeps a dismissal", () => {
    expect(reset({ done: ["set", "plan"], dismissed: true })).toEqual({ done: [], dismissed: true });
  });
  it("is kept for the visit in sessionStorage; junk or blocked storage is ignored", () => {
    const s = mem();
    save(s, { done: ["set"], dismissed: false });
    expect(load(s)).toEqual({ done: ["set"], dismissed: false });
    s.setItem(STORAGE_KEY, "{nope");
    expect(load(s)).toEqual(EMPTY);
    s.setItem(STORAGE_KEY, JSON.stringify({ done: ["set", "bogus"], dismissed: "yes" }));
    expect(load(s)).toEqual({ done: ["set"], dismissed: false });
    expect(() => save({ getItem: () => null, setItem: () => { throw new Error("blocked"); } }, EMPTY)).not.toThrow();
  });
});

describe("the demo store tells what happened", () => {
  it("a logged set, a finished workout and a reset; an un-ticked set says nothing", () => {
    const seen: string[] = [];
    const off = demoStore.subscribeActivity((a) => seen.push(a));
    demoStore.setSet("w", "a", 1, { weight: 100, reps: 5, done: false });
    demoStore.setSet("w", "a", 1, { weight: 100, reps: 5, done: true });
    demoStore.finish("w");
    demoStore.reset();
    off();
    expect(seen).toEqual(["set", "finish", "reset"]);
  });
});

import { readFileSync } from "node:fs";
describe("the card", () => {
  const c = readFileSync(new URL("../../components/demo/TryThis.tsx", import.meta.url), "utf8");
  it("mounts the demo-busy and building overlays only when needed (mounted, they lock the page's scroll)", () => {
    expect(c).toContain("{pending != null && <BuildingOverlay");
    expect(c).toContain("{busy != null && <DemoBusy");
  });
  it("has the Dismiss Try this button and says All done", () => {
    expect(c).toContain('aria-label="Dismiss Try this"');
    expect(c).toContain("All done");
  });
  it("is in the shell's flow, above the page, not fixed", () => {
    const s = readFileSync(new URL("../../components/demo/DemoShell.tsx", import.meta.url), "utf8");
    expect(s).toContain("<TryThis ");
    expect(s.indexOf("<TryThis ")).toBeLessThan(s.indexOf("{children}"));
    expect(c).not.toContain("fixed inset");
  });
});

describe("See the coach view lands on the coach's home", () => {
  it("the strip asks for /dashboard; DemoButton and the rest keep Today as the default", () => {
    expect(readFileSync(new URL("../../components/demo/TryThis.tsx", import.meta.url), "utf8")).toContain('useGuestSignIn({ next: "/dashboard" })');
    const g = readFileSync(new URL("../../components/athlete/guest.tsx", import.meta.url), "utf8");
    expect(g).toContain('opts.next ?? "/today"');
    expect(g).toContain("window.location.assign(next)");
  });
});

describe("the slim line", () => {
  const c = readFileSync(new URL("../../components/demo/TryThis.tsx", import.meta.url), "utf8");
  it("one line: Try this · the step, 'n of 5' at the right, and the close X; the size and weight of the Week line", () => {
    expect(c).toContain("Try this ·");
    expect(c).toContain("of {TRY_STEPS.length}");
    expect(c).toContain('aria-label="Dismiss Try this"');
    expect(c).toContain("text-[14px] text-ink-mute");
    expect(readFileSync(new URL("../../components/athlete/TodayScreen.tsx", import.meta.url), "utf8")).toContain('className="tnum mt-2 text-[14px] text-ink-mute"');
  });
  it("shows the first step not done yet, so it moves on as each is done", () => {
    expect(c).toContain("TRY_STEPS.findIndex((s) => !state.done.includes(s.id))");
  });
});
