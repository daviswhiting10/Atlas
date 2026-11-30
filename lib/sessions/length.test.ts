import { describe, expect, it } from "vitest";
import { cardioRow, sessionMinutes } from "./length";

describe("a session's length and its cardio row", () => {
  it("the whole length when kept, else durationMin as before", () => {
    expect(sessionMinutes({ durationMin: 20, totalMin: 45 })).toBe(45);
    expect(sessionMinutes({ durationMin: 20, totalMin: null })).toBe(20);
    expect(sessionMinutes({ durationMin: 50 })).toBe(50);
    expect(sessionMinutes({ durationMin: null })).toBeNull();
  });
  it("cardio beside lifts gets its own row; cardio alone or lifts alone get none", () => {
    expect(cardioRow({ activity: "WALK", durationMin: 20 }, 7)).toEqual({ name: "Walk", sets: "20 min" });
    expect(cardioRow({ activity: "RUN", durationMin: 30, distanceM: 3219 }, 1)).toEqual({ name: "Run", sets: "30 min · 2 mi" });
    expect(cardioRow({ activity: "OTHER", durationMin: null }, 1)).toEqual({ name: "Cardio", sets: "" });
    expect(cardioRow({ activity: "WALK", durationMin: 30 }, 0)).toBeNull();
    expect(cardioRow({ activity: null, durationMin: 45 }, 5)).toBeNull();
  });
});
