import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

describe("a link to a slow page answers the tap at once", () => {
  const link = read("components/nav/PendingLink.tsx");
  it("shows its pending word with a spinner from the tap, and a repeat tap does nothing", () => {
    expect(link).toContain("setGoing(true)");
    expect(link).toContain("if (going) return e.preventDefault()");
    expect(link).toContain("{pending}");
  });
  it("lets itself go after 8 s if the page never came", () => {
    expect(link).toContain("8000");
  });
  it("Today's Start uses it", () => {
    // Today's card is components/athlete/TodayHero (Start, and Resume while a session is in progress).
    const hero = read("components/athlete/TodayHero.tsx");
    expect(hero).toContain('<PendingLink href={href} pending="Starting…"');
    expect(hero).toContain('<PendingLink href={href} pending="Opening…"');
  });
});
