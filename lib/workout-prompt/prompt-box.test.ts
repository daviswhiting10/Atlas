import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HANDOFF_KEY, saveForEdit, takeForEdit } from "./handoff";
import type { ParsedWorkout } from "./types";

const r = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const w: ParsedWorkout = { type: "strength", title: "Bench day", estMinutes: 30, durationMin: null, rounds: null, missingReps: false, exercises: [{ exerciseId: null, name: "Bench", asWritten: "bench", unit: "reps", sets: [{ weight: 185, reps: 8 }] }] };
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };

describe("the Edit handoff to QuickLog", () => {
  it("is read once and then gone", () => {
    const s = memory();
    saveForEdit(w, s);
    expect(takeForEdit(s)).toEqual(w);
    expect(takeForEdit(s)).toBeNull();
  });
  it("junk in the store is ignored, not thrown", () => {
    const s = memory();
    s.setItem(HANDOFF_KEY, "{not json");
    expect(takeForEdit(s)).toBeNull();
    s.setItem(HANDOFF_KEY, JSON.stringify({ nope: 1 }));
    expect(takeForEdit(s)).toBeNull();
  });
});

describe("the Today prompt box", () => {
  it("sits under the Something else chips on the real Today (between Start and Log another workout in the demo layout), and not in the /demo (a guest has it, capped at 5 a day)", () => {
    const t = r("components/athlete/TodayScreen.tsx");
    expect(t).toContain("{doors && <SomethingElse prompt={prompt} />}");
    expect(r("components/athlete/SomethingElse.tsx")).toContain("{prompt && ");
    // The single-door layout keeps the old order: Start, the box, then "Log another workout".
    const at = t.indexOf("{!doors && prompt &&");
    expect(t.indexOf("/workouts/${next.id}")).toBeLessThan(at);
    expect(t.slice(at, at + 400)).toContain("Log another workout");
    expect(r("app/(client)/today/page.tsx")).toContain("athlete.isDemo ? undefined : <TodayPrompt />");
  });
  it("Start logging on a workout that is missing reps is Edit; the mic exists only where the browser has it", () => {
    const b = r("components/athlete/WorkoutPromptBox.tsx");
    expect(b).toContain("if (workout.missingReps) return edit();");
    expect(b).toContain("speech.supported &&");
    expect(r("hooks/use-speech-recognition.ts")).toContain("setSupported(ctor() != null)");
  });
  it("the sheet is drawn on <body> like the other sheets", () => {
    expect(r("components/athlete/WorkoutPromptBox.tsx")).toContain("document.body");
  });
});
