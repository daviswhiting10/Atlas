import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TOUR_ENDING, TOUR_SCREENS } from "./tour";
import { decide } from "@/lib/auth/route-policy";

const r = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
describe("/welcome is the tour", () => {
  it("opens on the first tour screen and has the six, in order", () => {
    expect(TOUR_SCREENS[0].headline).toBe("Programs are now free. Progress is the product.");
    expect(TOUR_SCREENS).toHaveLength(6);
    expect(r("app/welcome/page.tsx")).toContain("TOUR_SCREENS.map");
  });
  it('the old "Try Atlas three ways" page is gone', () => {
    expect(r("app/welcome/page.tsx")).not.toContain("three ways");
    expect(() => readFileSync(new URL("./welcome.ts", import.meta.url))).toThrow();
  });
  it("the last screen has the two buttons only, and the same two are small links in the top bar", () => {
    expect(TOUR_ENDING.map((b) => [b.label, b.href])).toEqual([["Look around", "/demo"], ["Train with it", "/start"]]);
    const p = r("app/welcome/page.tsx");
    expect(p).toContain('aria-label="Ways in"');
    expect(p.match(/TOUR_ENDING\.map/g)?.length).toBe(2);
    expect(p).toContain("sticky top-0");
  });
  it("/tour redirects to /welcome, and both stay public", () => {
    expect(r("next.config.mjs")).toContain('source: "/tour", destination: "/welcome"');
    expect(decide("/tour", null)).toEqual({ kind: "next" });
    expect(decide("/welcome", null)).toEqual({ kind: "next" });
  });
});
