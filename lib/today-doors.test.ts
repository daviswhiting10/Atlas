import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
describe("Today's two doors", () => {
  const today = read("components/athlete/TodayScreen.tsx");
  const door = read("components/athlete/SomethingElse.tsx");
  it("the real Today (the one with the Log button) shows the plan workout and Something else; the demo keeps one door", () => {
    expect(today).toContain("const doors = !!log && plan != null && next != null");
    expect(today).toContain("{doors && <SomethingElse prompt={prompt} />}");
    expect(today).toContain("{!doors && prompt &&");
    expect(today).toContain("Log another workout");
  });
  it("Start is still a single link to the workout", () => {
    // The card is components/athlete/TodayHero: Start (or Resume) is one link to the workout it is given.
    const hero = read("components/athlete/TodayHero.tsx");
    expect(hero).toContain("const href = `${base}/workouts/${workout.id}`;");
    expect(hero).toMatch(/<PendingLink href=\{href\} pending="Starting…"[^>]*>\s*Start\s*<\/PendingLink>/);
    expect(today).toContain("workout={{ id: hero.id,");
  });
  it("Walk, Run and Bike open the cardio sheet on that type; Lift goes to the logger; the prompt box stays", () => {
    for (const k of ["WALK", "RUN", "BIKE"]) expect(door).toContain(`cardio("${k}"`);
    expect(door).toContain('href="/workouts/new"');
    expect(door).toContain("{prompt && ");
  });
  it("a bike ride is saved as other cardio named Bike", () => {
    const sheet = read("components/athlete/QuickCardioSheet.tsx");
    expect(sheet).toContain('{ id: "BIKE", activity: "OTHER", label: "Bike" }');
    expect(sheet).toContain('kind === "SWIM" || kind === "BIKE" ? { label: chosen.label }');
  });
});
