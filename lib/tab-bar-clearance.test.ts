import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
describe("the last content clears the bottom tab bar, home bar included", () => {
  it("every screen with a bottom tab bar pads its main by the bar plus the home-bar inset", () => {
    for (const f of ["app/(client)/layout.tsx", "app/(dashboard)/layout.tsx", "components/demo/DemoShell.tsx"]) {
      const s = read(f);
      expect(s).toContain("pb-[calc(5.5rem_+_env(safe-area-inset-bottom,0px))]");
      expect(s).not.toContain("pb-28 pt-5");
    }
  });
  it("the bar itself pads its bottom by the inset", () => {
    expect(read("components/athlete/AppNav.tsx")).toContain('paddingBottom: "env(safe-area-inset-bottom, 0px)"');
  });
});
