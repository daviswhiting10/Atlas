import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
describe("Progress shows only progress; Records and Programs are on You", () => {
  it("Progress has no Records (the athlete's ProgressView is told records={false}) and no finished-goals list", () => {
    const s = read("components/athlete/ProgressScreen.tsx");
    expect(s).toContain("records={false}");
    expect(s).not.toContain("chapters");
    expect(s).not.toContain("Chapters");
    expect(read("app/(client)/progress/page.tsx")).not.toContain("endedGoals");
  });
  it("You has Records and Programs, streamed in", () => {
    const y = read("app/(client)/you/page.tsx");
    expect(y).toContain("<YouRecords />");
    expect(y).toContain("<YouPrograms clientId={athlete.clientId} />");
    expect(read("components/athlete/YouScreen.tsx")).toContain("{records}");
    expect(read("components/athlete/YouPrograms.tsx")).toContain(">Programs</h2>");
    expect(read("components/athlete/YouRecords.tsx")).toContain(">Records</h2>");
  });
  it("a finished goal is listed once on You, under Programs: Goals & challenges keeps Start a goal and the running one", () => {
    const g = read("components/challenges/GoalsAndChallenges.tsx");
    expect(g).toContain('.filter((g) => g.status === "ACTIVE")');
    expect(g).toContain("Start a goal");
    expect(g).not.toContain("endedAt");
    expect(read("components/athlete/YouPrograms.tsx")).toContain("endedGoals(clientId)");
  });
  it("a finished program never reads \"draft\" on You", () => {
    expect(read("components/athlete/YouPrograms.tsx")).not.toMatch(/draft["\s·]*<|" · draft"/);
    expect(read("components/athlete/YouPrograms.tsx")).not.toContain("c.chapter ?");
  });
  it("what a person reads says Program, not Chapter (copy only: routes, columns and function names stay)", () => {
    expect(read("components/goals/GoalSettings.tsx")).toContain("It becomes a program.");
    expect(read("components/goals/GoalToday.tsx")).toContain("see the program");
    expect(read("components/challenges/ChallengeFooter.tsx")).toContain("becomes a program you can read in You.");
    expect(read("app/(client)/goals/[id]/page.tsx")).toContain('title: "Program"');
    expect(read("app/(client)/challenges/[id]/page.tsx")).not.toMatch(/Read the chapter/);
    expect(read("lib/actions/goals.ts")).toContain("That program can't be sealed.");
    expect(read("app/(client)/goals/[id]/page.tsx")).toContain("/goals/"); // unchanged: no route rename
  });
});
