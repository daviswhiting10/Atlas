import { vi } from "vitest";
vi.hoisted(() => { process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"; });
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cardioInfo, cleanDistance, cleanLevel, cleanNote, isCardioMachine, lastFinished, lastFrom, noteCarrier, noteOf, noteSetFor, weightFields } from "./cardio-set";
import { defaultDistanceUnit } from "@/lib/athlete/cardio-fields";
import { setVolume, volumeOf, loggedVolume } from "./volume";
import { bulkIndices, missingWeight, needsWeight, queueBulk } from "./check-all";
import { addPending, clearDrafts, clearPendingNote, pendingKey, pendingNotes, readPending, setPendingNote, tickDiffers } from "./pending";
import { lastSetsByExercise } from "./last-time";
import { workOf } from "@/lib/history/work";
import { dayMode, sessionMode } from "@/lib/history/mode";
import { prsOverTime } from "@/lib/history/records";
import { buildSeries, sessionPoint } from "@/lib/plan/overload";
import type { HistorySession, HistorySet } from "@/lib/history/types";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("which exercises are cardio machines", () => {
  it("bikes, treadmills, rowers, ergs, ellipticals, stair climbers, steppers and the rest", () => {
    for (const n of [
      "Assault Bike", "Echo Bike", "Air Dyne", "Airdyne", "Stationary Bike", "Upright Bike", "Spin Bike", "Cycling", "Cycle",
      "Treadmill", "Incline Treadmill Walk", "Rower", "Rowing Machine", "Concept 2 Rower", "Row Erg", "Ski Erg", "SkiErg",
      "Elliptical", "Cross Trainer", "Arc Trainer", "Stair Master", "StairMaster", "Stair Climber", "Stairmill", "Stepper",
      "Versa Climber", "VersaClimber", "Jacob's Ladder", "Assault Bike Intervals",
    ])
      expect(isCardioMachine(n), n).toBe(true);
  });
  it("not a plank, a carry, a hang, a lift with a bar or bells, or a bicycle crunch", () => {
    for (const n of ["Plank", "Farmer's Carry", "Dead Hang", "Barbell Row", "Seated Cable Row", "Bent-over Rowing", "Bicycle Crunch", "Bike Crunch", "Sled Push", "Sled Row", "Run", "Walk", "Wall Sit", "Dumbbell Step Ups"])
      expect(isCardioMachine(n), n).toBe(false);
  });
  it("mode CARDIO is authoritative; otherwise a timed machine; a timed plank is not cardio", () => {
    expect(cardioInfo({ mode: "CARDIO", activity: "RUN", unit: "secs", name: "Easy Run" })).toEqual({ activity: "RUN", machine: false, levelLabel: null });
    expect(cardioInfo({ mode: "CARDIO", activity: null, unit: "secs", name: "Treadmill" })).toEqual({ activity: "OTHER", machine: true, levelLabel: "Incline" });
    expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Assault Bike" })).toEqual({ activity: null, machine: true, levelLabel: "Level" });
    expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Rowing Machine" })?.levelLabel).toBe("Level");
    expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Plank" })).toBeNull();
    expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Farmer's Carry" })).toBeNull();
    expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Dead Hang" })).toBeNull();
    // A bike counted in reps (calories, say) is the plan's business: it stays as it was.
    expect(cardioInfo({ mode: "STRENGTH", unit: "reps", name: "Assault Bike" })).toBeNull();
    expect(cardioInfo({ mode: "STRENGTH", unit: "reps", name: "Barbell Bench Press" })).toBeNull();
  });
  it("a timed run, walk or ride with no mode (the AI outline's and the sheet importer's rows) gets time and distance, no level", () => {
    expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Long Run" })).toEqual({ activity: "RUN", machine: false, levelLabel: null });
    expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Easy Run" })).toEqual({ activity: "RUN", machine: false, levelLabel: null });
    expect(cardioInfo({ mode: null, unit: "secs", name: "Tempo Run" })?.activity).toBe("RUN");
    expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Brisk Walk" })?.activity).toBe("WALK");
    expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Hike" })?.activity).toBe("WALK");
    expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Intervals" })?.activity).toBe("OTHER");
    // Not cardio: a carry, a lunge, a crawl, a wall walk, a band walk, a sled; and a run counted in reps stays the plan's business.
    for (const n of ["Farmer's Walk", "Farmers Walk", "Suitcase Walk", "Walking Lunge", "Bear Crawl", "Wall Walk", "Monster Walk", "Lateral Band Walk", "Sled Sprint", "Plank Walkouts"])
      expect(cardioInfo({ mode: "STRENGTH", unit: "secs", name: n }), n).toBeNull();
    expect(cardioInfo({ mode: "STRENGTH", unit: "reps", name: "Easy Run" })).toBeNull();
  });
  it("distance starts in metres on a rower or ski erg (by name), miles elsewhere", () => {
    for (const n of ["Rower", "Rowing Machine", "Concept 2 Rower", "Row Erg", "Ski Erg", "SkiErg"]) expect(defaultDistanceUnit(n), n).toBe("m");
    for (const n of ["Treadmill", "Assault Bike", "Easy Run", "Stair Climber"]) expect(defaultDistanceUnit(n), n).toBe("mi");
  });
  it("a cardio exercise has no weight field and is never asked for a weight, even a 'machine'", () => {
    const rower = cardioInfo({ mode: "STRENGTH", unit: "secs", name: "Rowing Machine" });
    const asked = needsWeight({ loaded: true, name: "Rowing Machine", equipment: "machine", prescribedWeight: false, everWeighted: false });
    expect(asked).toBe(true); // what the name alone would say
    expect(weightFields(rower, { loaded: true, needsWeight: asked })).toEqual({ loaded: false, needsWeight: false });
    expect(weightFields(null, { loaded: true, needsWeight: true })).toEqual({ loaded: true, needsWeight: true });
  });
});

describe("stored values", () => {
  it("level 0–100 one decimal, distance whole metres up to 500 km, note trimmed to 500", () => {
    expect(cleanLevel(8)).toBe(8);
    expect(cleanLevel(2.55)).toBe(2.6);
    expect(cleanLevel(-1)).toBeNull();
    expect(cleanLevel(101)).toBeNull();
    expect(cleanDistance(3218.69)).toBe(3219);
    expect(cleanDistance(0)).toBeNull();
    expect(cleanDistance(600_000)).toBeNull();
    expect(cleanNote("  felt good  ")).toBe("felt good");
    expect(cleanNote("   ")).toBeNull();
    expect(cleanNote("x".repeat(600))).toHaveLength(500);
  });
});

describe("level and distance never count as weight", () => {
  const bike = { weight: null, reps: 900, completed: true, timed: true, distanceM: 8000, level: 8 };
  it("no volume, whatever the level", () => {
    expect(setVolume(bike)).toBe(0);
    expect(volumeOf([bike, { ...bike, level: 20 }])).toBe(0);
    expect(loggedVolume([{ unit: "secs", sets: [{ weight: null, reps: 900, done: true, distanceM: 8000, level: 8 } as never] }])).toBe(0);
  });
  it("never 'ever loaded' or a weighted record: the series has no weight", () => {
    const p = sessionPoint("2026-12-01", [{ weight: null, reps: 900, completed: true, level: 8, distanceM: 8000 } as never], false, true)!;
    expect(p.weight).toBeNull();
    expect(buildSeries([p]).some((x) => x.weight != null)).toBe(false);
  });
  it("records are the same with or without distance and level", () => {
    const at = (d: string, extra: Partial<HistorySet>): HistorySession => ({ id: d, date: new Date(`${d}T12:00:00Z`), completedAt: new Date(`${d}T13:00:00Z`), durationMin: 30, sets: [{ exerciseId: "bike", weight: null, reps: 900, completed: true, timed: true, ...extra }] });
    const plain = [at("2026-11-01", {}), at("2026-11-08", {})];
    const rich = [at("2026-11-01", { distanceM: 8000, level: 8 } as never), at("2026-11-08", { distanceM: 9000, level: 12 } as never)];
    for (const metric of ["weight", "e1rm"] as const) expect(prsOverTime(rich, { metric, timeZone: "UTC" })).toEqual(prsOverTime(plain, { metric, timeZone: "UTC" }));
  });
  it("work units and the day's mode don't change when a bike set gains distance and level", () => {
    const base: HistorySession = { id: "s", date: new Date("2026-12-01T12:00:00Z"), completedAt: new Date("2026-12-01T13:00:00Z"), durationMin: 40, sets: [
      { exerciseId: "bike", weight: null, reps: 900, completed: true, timed: true },
      { exerciseId: "squat", weight: 185, reps: 5, completed: true },
    ] };
    const rich: HistorySession = { ...base, sets: [{ ...base.sets[0], distanceM: 8000, level: 8 } as HistorySet, base.sets[1]] };
    expect(workOf(rich)).toEqual(workOf(base));
    expect(sessionMode(rich)).toBe(sessionMode(base));
    expect(dayMode([{ mode: sessionMode(rich), minutes: 40 }])).toBe(dayMode([{ mode: sessionMode(base), minutes: 40 }]));
  });
  it("the weight guard never asks on a cardio row", () => {
    const out = missingWeight([{ ex: { name: "Treadmill", needsWeight: false }, idx: [0] }], () => true);
    expect(out.message).toBeNull();
    expect(out.groups).toHaveLength(1);
  });
});

describe("Check all on a cardio row", () => {
  it("ticks a set with a time and no distance; one with no time waits", () => {
    const sets = [{ reps: 1200, distanceM: null }, { reps: null, distanceM: 3000 }];
    expect(bulkIndices([false, false], "check", sets.map((x) => (x.reps ?? 0) > 0))).toEqual([0]);
  });
  it("keeps the distance and level with each tick, so offline and a reload send them", () => {
    const st = mem();
    queueBulk(st, "w1", [{ aweId: "a1", setNumber: 1, done: true, weight: null, reps: 1200, implements: null, distanceM: 3219, level: 3 }], 1_000);
    const t = readPending(st, "w1", 2_000)[pendingKey("a1", 1)];
    expect(t).toMatchObject({ done: true, reps: 1200, distanceM: 3219, level: 3 });
    // A strength set's tick carries no cardio fields at all.
    queueBulk(st, "w1", [{ aweId: "a2", setNumber: 1, done: true, weight: 100, reps: 5 }], 1_000);
    expect(readPending(st, "w1", 2_000)[pendingKey("a2", 1)]).not.toHaveProperty("level");
  });
});

describe("the note: kept on the phone until a set's save carries it", () => {
  it("a note typed before any tick survives a reload and is not a set to resend", () => {
    const st = mem();
    setPendingNote(st, "w1", "a1", "Knee felt fine", 1_000);
    expect(pendingNotes(st, "w1", 2_000)).toEqual({ a1: "Knee felt fine" });
    // The resend loop reads set numbers from the keys: the note's key has none.
    expect(Object.keys(readPending(st, "w1", 2_000)).every((k) => k.endsWith(":note") || Number.isInteger(Number(k.split(":")[1])))).toBe(true);
    expect(Number("note")).toBeNaN();
  });
  it("cleared only when the server has that very note (a newer one typed meanwhile stays)", () => {
    const st = mem();
    setPendingNote(st, "w1", "a1", "first", 1_000);
    setPendingNote(st, "w1", "a1", "second", 1_500);
    clearPendingNote(st, "w1", "a1", "first");
    expect(pendingNotes(st, "w1", 2_000)).toEqual({ a1: "second" });
    clearPendingNote(st, "w1", "a1", "second");
    expect(pendingNotes(st, "w1", 2_000)).toEqual({});
  });
  it("goes with the lowest set already saved or ticked; with none, it waits (no session is started for a note)", () => {
    expect(noteSetFor([{ setNumber: 1, done: false, setLogId: null }, { setNumber: 2, done: false, setLogId: null }])).toBeNull();
    expect(noteSetFor([{ setNumber: 1, done: false, setLogId: null }, { setNumber: 2, done: true, setLogId: null }])).toBe(2);
    expect(noteSetFor([{ setNumber: 3, done: true, setLogId: "x" }, { setNumber: 2, done: false, setLogId: "y" }])).toBe(2);
  });
  it("lives on the row that has it, else the lowest-numbered row", () => {
    expect(noteCarrier([{ setNumber: 2, note: null }, { setNumber: 1, note: null }])?.setNumber).toBe(1);
    expect(noteCarrier([{ setNumber: 1, note: null }, { setNumber: 3, note: "hi" }])?.setNumber).toBe(3);
    expect(noteCarrier([])).toBeNull();
    expect(noteOf([{ setNumber: 1, note: " ok " }])).toBe("ok");
  });
  it("values typed into a cardio set before its tick are a draft: kept for a reload, replaced by the tick, dropped on a renumber", () => {
    const st = mem();
    addPending(st, "w1", pendingKey("a1", 1), { done: false, draft: true, reps: 1200, distanceM: 3219, level: 3 }, 1_000);
    expect(readPending(st, "w1", 2_000)[pendingKey("a1", 1)]).toMatchObject({ draft: true, distanceM: 3219, level: 3 });
    queueBulk(st, "w1", [{ aweId: "a1", setNumber: 1, done: true, weight: null, reps: 1200, distanceM: 3219, level: 3 }], 1_500);
    expect(readPending(st, "w1", 2_000)[pendingKey("a1", 1)].draft).toBeUndefined();
    addPending(st, "w1", pendingKey("a1", 2), { done: false, draft: true, reps: 600 }, 1_000);
    setPendingNote(st, "w1", "a1", "keep me", 1_000);
    clearDrafts(st, "w1", "a1");
    expect(Object.keys(readPending(st, "w1", 2_000)).sort()).toEqual(["a1:1", "a1:note"]);
  });
  it("a value edited after the tick is sent again after a reload; an unchanged one isn't", () => {
    expect(tickDiffers({ done: true, at: 0, reps: 1200, distanceM: 3219, level: 3 }, { weight: null, reps: 1200, distanceM: 3219, level: 2 })).toBe(true);
    expect(tickDiffers({ done: true, at: 0, reps: 1200, distanceM: 3219, level: 3 }, { weight: null, reps: 1200, distanceM: 3219, level: 3 })).toBe(false);
    expect(tickDiffers({ done: true, at: 0, weight: 100, reps: 5 }, { weight: 100, reps: 5 })).toBe(false);
  });
});

describe("Last time: the same exercise's most recent finished session", () => {
  const row = (workoutLogId: string, day: string, finished: boolean, o: Partial<{ setNumber: number; reps: number | null; distanceM: number | null; level: number | null; note: string | null; completed: boolean }>) => ({
    workoutLogId, date: new Date(`${day}T12:00:00Z`), finished, setNumber: 1, reps: 1200, distanceM: null, level: null, note: null, completed: true, ...o,
  });
  it("time, distance, level and the note; an unfinished newer session is skipped", () => {
    const rows = [
      row("old", "2026-11-20", true, { reps: 900, level: 5 }),
      row("last", "2026-11-27", true, { reps: 1200, distanceM: 3219, level: 3 }),
      row("last", "2026-11-27", true, { setNumber: 2, reps: 300, note: "Incline 3 felt easy" }),
      row("open", "2026-12-01", false, { reps: 60 }),
    ];
    expect(lastFrom(lastFinished(rows), true)).toEqual({ seconds: 1200, distanceM: 3219, level: 3, note: "Incline 3 felt easy" });
  });
  it("strength: the note only, never weight or reps as cardio values", () => {
    expect(lastFrom([row("a", "2026-11-27", true, { reps: 5, note: "Bar speed good" })], false)).toEqual({ seconds: null, distanceM: null, level: null, note: "Bar speed good" });
    expect(lastFrom([row("a", "2026-11-27", true, { reps: 5 })], false)).toBeNull();
  });
  it("the coach's 'last time' keeps distance, level and note per exercise, never another's", () => {
    const out = lastSetsByExercise([
      { exerciseId: "tread", day: "2026-11-27", weight: null, reps: 1200, rpe: null, completed: true, distanceM: 3219, level: 3, note: "easy" },
      { exerciseId: "bike", day: "2026-11-27", weight: null, reps: 900, rpe: null, completed: true, distanceM: null, level: 8, note: null },
    ]);
    expect(out.get("tread")).toEqual([{ weight: null, reps: 1200, rpe: null, completed: true, distanceM: 3219, level: 3, note: "easy" }]);
    expect(out.get("bike")?.[0]).toMatchObject({ level: 8, distanceM: null, note: null });
  });
});

describe("the loggers", () => {
  const athlete = readFileSync(new URL("../../components/athlete/WorkoutLogger.tsx", import.meta.url), "utf8");
  it("the athlete's cardio row is W2's CardioSetRow with the level shown, and every exercise has a note", () => {
    expect(athlete).toContain("<CardioSetRow");
    expect(athlete).toMatch(/<CardioSetRow[\s\S]*?showLevel[\s\S]*?\/>/);
    expect(athlete).toContain("<ExerciseNote");
    expect(athlete).toContain("<LastTimeLine");
  });
  it("a cardio save sends no weight", () => {
    expect(athlete).toContain("weight: cardio ? null : s.weight,");
  });
});
