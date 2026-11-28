import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("the note on Session complete", () => {
  it("doesn't tell someone who has no coach to tell their coach (an athlete who started on their own sees this screen too)", () => {
    const src = readFileSync(new URL("../../components/athlete/MySessionNote.tsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/placeholder="[^"]*coach/i);
  });
});
