import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

describe("a coach's client card says 'No plan' only when the client has no plan", () => {
  const card = read("app/(dashboard)/dashboard/DashboardView.tsx");
  it("the label is tied to standing === 'no-plan', not to 'anything but on track' (an overdue client with a live plan is not 'No plan')", () => {
    expect(card).toContain('r.standing === "no-plan" ?');
    expect(card).not.toMatch(/on-track" \? \([\s\S]{0,300}\) : \(\s*<span[^>]*>No plan<\/span>/);
  });
  it("overdue is still a filter chip the coach picks, not a tag", () => {
    expect(card).toContain("Overdue");
  });
});
