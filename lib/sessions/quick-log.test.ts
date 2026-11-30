import { describe, expect, it } from "vitest";
import { QuickSessionInput, cleanSession, describeLast, describeLogged, matchesTokens, prefillSets, searchTokens } from "./quick-log";

const base = { date: "2026-11-13", exercises: [] as unknown[] };

describe("QuickSessionInput", () => {
  it("cardio on the session: its kind and metres when sent, left out (untouched on an edit) when not", () => {
    const walk = { date: "2026-11-30", title: "Walk and bench", durationMin: 20, activity: "WALK", distanceM: null, exercises: [{ exerciseId: "x1", name: "Bench", sets: [{ weight: 185, reps: 8, band: null }] }] };
    expect(cleanSession(QuickSessionInput.parse(walk))).toMatchObject({ totalSets: 1, durationMin: 20, activity: "WALK", distanceM: null });
    expect(cleanSession(QuickSessionInput.parse({ ...walk, exercises: [], activity: "RUN", distanceM: 3218.7 }))).toMatchObject({ activity: "RUN", distanceM: 3219 });
    expect("activity" in cleanSession(QuickSessionInput.parse({ ...walk, activity: undefined, distanceM: undefined }))).toBe(false);
    expect(cleanSession(QuickSessionInput.parse({ ...walk, activity: null, distanceM: 500 }))).toMatchObject({ activity: null, distanceM: null });
    expect(QuickSessionInput.safeParse({ ...walk, activity: "BIKE" }).success).toBe(false);
  });
  it("the whole length and the words: sent, kept (words trimmed, cut at 2,000); left out, the whole length is untouched", () => {
    const walk = { date: "2026-11-30", durationMin: 20, activity: "WALK", exercises: [{ exerciseId: "x1", name: "Bench", sets: [{ weight: 185, reps: 8, band: null }] }] };
    expect(cleanSession(QuickSessionInput.parse({ ...walk, totalMin: 45, promptText: "  45 minutes: walked 20  " }))).toMatchObject({ durationMin: 20, totalMin: 45, promptText: "45 minutes: walked 20" });
    expect(cleanSession(QuickSessionInput.parse({ ...walk, totalMin: null })).totalMin).toBeNull();
    const left = cleanSession(QuickSessionInput.parse(walk));
    expect("totalMin" in left).toBe(false);
    expect(left.promptText).toBeNull();
    expect(cleanSession(QuickSessionInput.parse({ ...walk, promptText: "y".repeat(2500) })).promptText).toHaveLength(2000);
    expect(QuickSessionInput.safeParse({ ...walk, totalMin: 0 }).success).toBe(false);
    expect(QuickSessionInput.safeParse({ ...walk, totalMin: 601 }).success).toBe(false);
  });
  it("lets a workout with no exercises through only with a name and a time", () => {
    expect(QuickSessionInput.safeParse(base).success).toBe(false);
    expect(QuickSessionInput.safeParse({ ...base, title: "Walk" }).success).toBe(false);
    expect(QuickSessionInput.safeParse({ ...base, durationMin: 45 }).success).toBe(false);
    expect(QuickSessionInput.safeParse({ ...base, title: "Walk", durationMin: 45 }).success).toBe(true);
    expect(QuickSessionInput.safeParse({ ...base, title: "  ", durationMin: 45 }).success).toBe(false);
    expect(cleanSession(QuickSessionInput.parse({ ...base, title: "Walk", durationMin: 45 }))).toMatchObject({ exercises: [], totalSets: 0, title: "Walk", durationMin: 45 });
  });

  it("needs a real day", () => {
    const one = { ...base, exercises: [{ exerciseId: null, name: "Sled push", sets: [{ weight: null, reps: 3, band: null }] }] };
    expect(QuickSessionInput.safeParse(one).success).toBe(true);
    expect(QuickSessionInput.safeParse({ ...one, date: "11/13/2026" }).success).toBe(false);
  });

  it("refuses silly numbers and unknown bands", () => {
    const bad = (s: object) => QuickSessionInput.safeParse({ ...base, exercises: [{ exerciseId: "x", name: "Squat", sets: [{ weight: null, reps: 5, band: null, ...s }] }] }).success;
    expect(bad({ weight: -5 })).toBe(false);
    expect(bad({ weight: 99999 })).toBe(false);
    expect(bad({ band: "pink" })).toBe(false);
    expect(bad({ band: "blue" })).toBe(true);
  });
});

describe("cleanSession", () => {
  it("keeps sets with reps, drops empty rows and empty exercises", () => {
    const out = cleanSession(
      QuickSessionInput.parse({
        ...base,
        title: "  ",
        exercises: [
          { exerciseId: "a", name: " Goblet   Squat ", sets: [{ weight: 45, reps: 10, band: null }, { weight: 45, reps: null, band: null }, { weight: 0, reps: 8.4, band: null }] },
          { exerciseId: null, name: "Sled push", sets: [{ weight: null, reps: null, band: null }] },
        ],
      })
    );
    expect(out.exercises).toEqual([{ exerciseId: "a", name: "Goblet Squat", sets: [{ weight: 45, reps: 10, band: null }, { weight: null, reps: 8, band: null }] }]);
    expect(out.totalSets).toBe(2);
    expect(out.title).toBeNull();
  });
});

describe("search", () => {
  it("expands coach shorthand", () => {
    expect(searchTokens("DB ro")).toEqual(["dumbbell", "ro"]);
    expect(searchTokens("kb swing")).toEqual(["kettlebell", "swing"]);
    expect(searchTokens("rdl")).toEqual(["romanian", "deadlift"]);
  });

  it("finds names containing every word", () => {
    const t = searchTokens("db ro");
    expect(matchesTokens("Dumbbell Row", t)).toBe(true);
    expect(matchesTokens("Dumbbell Romanian Deadlift", t)).toBe(true);
    expect(matchesTokens("Dumbbell Bench Press", t)).toBe(false);
    expect(matchesTokens("Anything", [])).toBe(false);
  });
});

describe("last time", () => {
  const s = (reps: number | null, weight: number | null = null, band: null | "blue" = null) => ({ reps, weight, band });

  it("describes it the way a coach writes it", () => {
    expect(describeLast({ date: "2026-11-06", unit: "reps", sets: [s(10, 45), s(10, 45), s(10, 45)] })).toBe("3 × 10 @ 45 lb");
    expect(describeLast({ date: "2026-11-06", unit: "reps", sets: [s(10, 40), s(8, 45), s(6, 50)] })).toBe("10, 8, 6 @ 40–50 lb");
    expect(describeLast({ date: "2026-11-06", unit: "secs", sets: [s(45), s(45), s(45)] })).toBe("3 × 45 sec");
    expect(describeLast({ date: "2026-11-06", unit: "reps", sets: [s(12, null, "blue"), s(12, null, "blue")] })).toBe("2 × 12 · blue band");
    expect(describeLast({ date: "2026-11-06", unit: "reps", sets: [s(15), s(12)] })).toBe("15, 12");
  });

  it("prefills as many sets as last time, or 3 empty rows", () => {
    expect(prefillSets(null)).toEqual([s(null), s(null), s(null)]);
    expect(prefillSets({ date: "2026-11-06", unit: "reps", sets: [s(10, 45), s(8, 50)] })).toEqual([s(10, 45), s(8, 50)]);
    expect(prefillSets({ date: "2026-11-06", unit: "reps", sets: [s(null, 45)] })).toHaveLength(3);
  });

  it("sums up an exercise being logged in the same words, counting only sets with reps", () => {
    expect(describeLogged([s(10, 135), s(10, 135), s(10, 135)], "reps")).toBe("3 × 10 @ 135 lb");
    expect(describeLogged([s(10, 135), s(null, 135), s(0, 135)], "reps")).toBe("1 × 10 @ 135 lb");
    expect(describeLogged([s(30), s(30)], "secs")).toBe("2 × 30 sec");
    expect(describeLogged([s(null), s(null)], "reps")).toBe("");
  });
});
