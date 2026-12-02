import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defaultDistanceUnit, formatDistance, lastValues, levelNumber, parseDistance, parseLevel } from "./cardio-fields";

describe("distance: stored in metres, shown in the unit", () => {
  it("shows miles and kilometres to one decimal, never '3.0', and metres whole", () => {
    expect(formatDistance(5000, "km")).toBe("5");
    expect(formatDistance(4989, "mi")).toBe("3.1");
    expect(formatDistance(1609.344, "mi")).toBe("1");
    expect(formatDistance(2000, "m")).toBe("2000");
    expect(formatDistance(2000.4, "m")).toBe("2000");
    expect(formatDistance(null, "mi")).toBe("");
    expect(formatDistance(0, "km")).toBe("");
  });
  it("reads what was typed back to whole metres", () => {
    expect(parseDistance("3.1", "mi")).toBe(4989);
    expect(parseDistance("5", "km")).toBe(5000);
    expect(parseDistance("2000", "m")).toBe(2000);
    expect(parseDistance("5,5", "km")).toBe(5500);
    expect(parseDistance(".5", "km")).toBe(500);
  });
  it("refuses empty, zero, words, signs and absurd distances", () => {
    for (const t of ["", " ", "0", "abc", "-3", "3.1.2", "1e3", "5 km"]) expect(parseDistance(t, "km")).toBeNull();
    expect(parseDistance("2000", "mi")).toBeNull();
    expect(parseDistance("99999999", "m")).toBeNull();
  });
  it("a unit switch shows the same ride in the other unit", () => {
    const m = parseDistance("3.1", "mi")!;
    expect(formatDistance(m, "km")).toBe("5");
  });
  it("starts in metres on a rower or ski erg, miles on everything else", () => {
    for (const s of ["rower", "rowing-machine", "ski-erg", "skierg", "row-erg"]) expect(defaultDistanceUnit(s)).toBe("m");
    for (const s of ["treadmill", "stationary-bike", "stair-climber", "elliptical", "barbell-row", "seated-row", "", null]) expect(defaultDistanceUnit(s as string | null)).toBe("mi");
  });
});

describe("level or incline", () => {
  it("one decimal, 0 to 99", () => {
    expect(parseLevel("8")).toBe(8);
    expect(parseLevel("2.5")).toBe(2.5);
    expect(parseLevel("2,5")).toBe(2.5);
    for (const t of ["", "x", "100", "-1", "2.55", "1."]) expect(parseLevel(t)).toBeNull();
    expect(levelNumber(8)).toBe("8");
    expect(levelNumber(2.5)).toBe("2.5");
    expect(levelNumber(null)).toBe("");
  });
});

describe("the Last time line", () => {
  it("20:00 · 3.1 mi · Level 8, leaving out what is not there", () => {
    expect(lastValues({ seconds: 1200, distanceM: 4989, level: 8, note: null }, "mi", "Level")).toBe("20:00 · 3.1 mi · Level 8");
    expect(lastValues({ seconds: 1200, distanceM: null, level: null, note: null }, "mi", "Level")).toBe("20:00");
    expect(lastValues({ seconds: 600, distanceM: 2000, level: 3, note: null }, "m", "Level")).toBe("10:00 · 2000 m · Level 3");
    expect(lastValues({ seconds: 900, distanceM: 1500, level: 2.5, note: null }, "km", "Incline")).toBe("15:00 · 1.5 km · Incline 2.5");
    expect(lastValues({ seconds: 900, distanceM: null, level: 5, note: "x" }, "mi", null)).toBe("15:00"); // no level label: the level is not shown
    expect(lastValues(null, "mi", "Level")).toBe("");
  });
});

describe("the components", () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
  it("a cardio row never has a weight field, and the tick needs only a time", () => {
    const c = read("components/athlete/CardioFields.tsx");
    expect(c).not.toMatch(/\blb\b|weight/i);
    expect(c).toContain("const canTick = value.seconds != null && value.seconds > 0;");
    expect(c).toContain("disabled={!canTick && !done}");
  });
  it("the level field is hidden by default, and drawn only on a machine, with its label, when showLevel is on", () => {
    const c = read("components/athlete/CardioFields.tsx");
    expect(c).toContain("showLevel = false,");
    expect(c).toContain("showLevel && cardio.machine && cardio.levelLabel");
  });
});
