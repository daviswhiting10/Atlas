import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TOUR_ENDING, TOUR_SCREENS } from "./tour";

describe("/tour", () => {
  it("six screens, in order, with the headlines as written", () => {
    expect(TOUR_SCREENS.map((s) => s.headline)).toEqual([
      "Programs are now free. Progress is the product.",
      "Say it. It's logged.",
      "Tell your AI. Atlas remembers.",
      "See yourself get stronger.",
      "Coach every client from one screen.",
      "Built for your AI from day one.",
    ]);
  });
  it("the last screen has the two buttons and no picture", () => {
    expect(TOUR_SCREENS[5].images).toHaveLength(0);
    expect(TOUR_ENDING.map((b) => [b.label, b.href])).toEqual([["Look around", "/demo"], ["Train with it", "/start"]]);
  });
  it("every screenshot exists, is small, and says what it shows", () => {
    let total = 0;
    for (const im of TOUR_SCREENS.flatMap((s) => s.images)) {
      const f = new URL(`../public${im.src}`, import.meta.url);
      expect(existsSync(f)).toBe(true);
      total += statSync(f).size;
      expect(im.alt.length).toBeGreaterThan(20);
    }
    expect(total).toBeLessThan(400 * 1024);
  });
  it("no competitor names, no market numbers", () => {
    const text = JSON.stringify(TOUR_SCREENS) + readFileSync(new URL("../app/welcome/page.tsx", import.meta.url), "utf8");
    for (const bad of ["Strong", "Hevy", "Fitbod", "JEFIT", "MyFitnessPal", "Peloton", "TrueCoach", "billion", "million", "market"]) expect(text).not.toContain(bad);
  });
  it("is a static page with no client code", () => {
    expect(readFileSync(new URL("../app/welcome/page.tsx", import.meta.url), "utf8")).not.toContain('"use client"');
  });
});
