import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
describe("the coach logger's Date, week and day sheet", () => {
  const l = read("app/(dashboard)/clients/[id]/log/WorkoutLogger.tsx");
  it("week and day are chip rows, not native selects", () => {
    expect(l).toContain("<ChipRow");
    expect(l).toContain('label="Week"');
    expect(l).toContain('label="Day"');
    expect(l).not.toMatch(/<select/);
  });
  it("a finished week or day has a dot, not a tick, and Day 1 is the first workout of the week", () => {
    expect(l).toContain("done: availableWorkouts.filter((w) => getWeekNum(w) === wk).every((w) => w.status === \"LOGGED\")");
    expect(l).toContain('done: w.status === "LOGGED"');
    expect(l).not.toContain('" ✓"');
    expect(l).toContain("a.scheduledDate.localeCompare(b.scheduledDate)");
  });
  it("the Done on field can't be wider than the sheet", () => {
    expect(l).toContain("block h-11 w-full min-w-0 max-w-full appearance-none");
  });
  it("the chip row is a radio group with 44px chips, wrapping up to 8 and scrolling past that", () => {
    const c = read("components/ui/chip-row.tsx");
    expect(c).toContain('role="radiogroup"');
    expect(c).toContain('role="radio"');
    expect(c).toContain("h-11");
    expect(c).toContain("chips.length > 8");
  });
});
