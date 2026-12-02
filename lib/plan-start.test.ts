import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOORS, initialDoor, toggleDoor, type Door } from "./plan-start";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("the three rows", () => {
  it("opening a row opens it", () => expect(toggleDoor(null, "atlas")).toBe("atlas"));
  it("opening another closes the first", () => {
    let open: Door | null = null;
    open = toggleDoor(open, "import");
    expect(open).toBe("import");
    open = toggleDoor(open, "own");
    expect(open).toBe("own"); // one open at a time
    open = toggleDoor(open, "atlas");
    expect(open).toBe("atlas");
  });
  it("tapping the open row closes it, leaving nothing open", () => expect(toggleDoor("own", "own")).toBeNull());
  it("whatever is tapped, never more than one is open", () => {
    let open: Door | null = null;
    const taps: Door[] = ["import", "own", "own", "atlas", "import", "atlas", "atlas", "own"];
    for (const t of taps) {
      open = toggleDoor(open, t);
      expect(DOORS.filter((d) => d === open).length).toBeLessThanOrEqual(1);
    }
  });
  it("a ?tab= link opens its door", () => {
    expect(initialDoor("import")).toBe("import");
    expect(initialDoor("build")).toBe("atlas");
    expect(initialDoor("plan")).toBeNull();
    expect(initialDoor(null)).toBeNull();
  });
});

describe("the rows (static)", () => {
  // The rows live in one shared component, used by the coach's Plan tab and the athlete's empty Today.
  const start = read("components/plan/DoorRows.tsx");
  const detail = read("app/(dashboard)/clients/[id]/ClientDetail.tsx");
  it("each row is at least 44 px tall and shows an instant pressed state", () => {
    expect(start).toMatch(/min-h-\[(6\d|7\d)px\]/);
    expect(start).toContain("onPointerDown");
    expect(read("components/coach/PlanStart.tsx")).toContain("<DoorRows");
    expect(read("components/athlete/NoPlanCard.tsx")).toContain("<DoorRows");
  });
  it("the Plan tab shows the three rows, and the old stack of cards is gone", () => {
    expect(detail).toContain("<PlanStart");
    expect(detail).not.toContain("Build with Atlas");
    expect(detail).not.toContain("<AssignFromLibrary");
  });
  it("import keeps the context box and Week 1 started inside a collapsed Details", () => {
    const up = read("components/coach/SheetPlanUpload.tsx");
    expect(up).toMatch(/<details[^>]*>[\s\S]*Details[\s\S]*Context[\s\S]*Week 1 started[\s\S]*<\/details>/);
  });
});
