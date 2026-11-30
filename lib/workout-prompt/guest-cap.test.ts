import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GUEST_AI_PER_DAY, aiCapMessage, overAICap } from "@/lib/coach/self-serve-rules";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
describe("a guest's AI calls on Today", () => {
  it("is 5 a day: the 6th is over, with the cap's own line", () => {
    expect(GUEST_AI_PER_DAY).toBe(5);
    expect(overAICap(4, GUEST_AI_PER_DAY)).toBe(false);
    expect(overAICap(5, GUEST_AI_PER_DAY)).toBe(true);
    expect(aiCapMessage(GUEST_AI_PER_DAY)).toBe("That's today's 5 AI requests. More tomorrow.");
  });
  it("the route checks it for guests (before the AI call) and answers 429 with that line", () => {
    const r = read("app/api/sessions/from-prompt/route.ts");
    expect(r).toContain("isGuestEmail(user.email)) await assertGuestAICap(user.id)");
    expect(r.indexOf("assertGuestAICap(user.id)")).toBeLessThan(r.indexOf("await parseWorkoutPrompt("));
    expect(r).toContain("err instanceof AICapError");
  });
  it("the box is for everyone but the /demo, and the old 'save your account to type' nudge is gone", () => {
    expect(read("app/(client)/today/page.tsx")).toContain("athlete.isDemo ? undefined : <TodayPrompt />");
    expect(read("components/athlete/TodayScreen.tsx")).not.toContain("log by typing or talking");
  });
});
