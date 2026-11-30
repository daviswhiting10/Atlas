import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emailHeading } from "@/components/coach/InviteConfirm";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
describe("no gendered wording in what people read", () => {
  it("the Invite sheet's heading is the client's first name, or 'Client's email'", () => {
    expect(emailHeading("Maya Torres")).toBe("Maya's email");
    expect(emailHeading("  Dev  ")).toBe("Dev's email");
    expect(emailHeading("James Lee")).toBe("James's email");
    expect(emailHeading("")).toBe("Client's email");
    expect(emailHeading(null)).toBe("Client's email");
    expect(emailHeading(undefined)).toBe("Client's email");
    expect(read("components/coach/InviteConfirm.tsx")).not.toContain("Her email");
    expect(read("app/(dashboard)/clients/[id]/ClientDetail.tsx")).toContain("<InviteConfirm name={client.fullName}");
  });
  it("the delete sheet, the log placeholder and the change-email refusal use their or they", () => {
    const d = read("components/coach/DeleteClientSheet.tsx");
    expect(d).toContain("Their plans");
    expect(d).toContain("Their login,");
    expect(read("app/(dashboard)/clients/[id]/log/WorkoutLogger.tsx")).toContain('placeholder="Crushed it today');
    expect(read("lib/clients/change-email.ts")).toContain("They sign in with this email, so it can't be empty.");
  });
  it("what people read has no he, she, his, her, him in the app's components, pages and messages", () => {
    // The plan-text parser (lib/programs/plan-context.ts) matches the words people type; it prints none.
    const files = ["components/coach/InviteConfirm.tsx", "components/coach/DeleteClientSheet.tsx", "components/athlete/TodayScreen.tsx", "components/athlete/RefreshWhileEmpty.tsx", "lib/clients/change-email.ts", "lib/athlete/empty-state.ts", "lib/athlete/coached.ts", "lib/goals/templates.ts"];
    for (const f of files) expect(read(f), f).not.toMatch(/\b(he|she|his|hers?|him|himself|herself)\b/i);
  });
});
