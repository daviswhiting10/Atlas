import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const has = (p: string) => existsSync(new URL(`../../${p}`, import.meta.url));
const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

describe("every tab shows a frame the instant it is tapped", () => {
  it.each(["app/(client)/today/loading.tsx", "app/(client)/plan/loading.tsx", "app/(client)/progress/loading.tsx", "app/(client)/you/loading.tsx", "app/(dashboard)/dashboard/loading.tsx"])("%s exists and marks itself busy", (f) => {
    expect(has(f)).toBe(true);
    expect(read(f)).toContain('aria-busy="true"');
  });
  it("pages under a tab that were not framed before stay unframed (their loading is empty)", () => {
    expect(read("app/(client)/plan/new/loading.tsx")).toContain("return null");
    expect(read("app/(client)/you/nutrition/loading.tsx")).toContain("return null");
  });
});
