import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
describe("Atlas installs to the home screen", () => {
  const m = JSON.parse(read("public/manifest.json")) as { display: string; id: string; scope: string; start_url: string; theme_color: string; background_color: string; icons: Array<{ src: string; sizes: string; purpose: string }> };
  it("the manifest is standalone with an id, a scope and the dark colors", () => {
    expect(m.display).toBe("standalone");
    expect(m.id).toBe("/");
    expect(m.scope).toBe("/");
    expect(m.start_url).toBe("/");
    expect(m.theme_color).toBe("#141417");
    expect(m.background_color).toBe("#141417");
  });
  it("it has any and maskable icons at 192 and 512 (the Atlas mark), never one icon marked both", () => {
    for (const size of ["192x192", "512x512"]) for (const purpose of ["any", "maskable"]) expect(m.icons.some((i) => i.sizes === size && i.purpose === purpose)).toBe(true);
    expect(m.icons.some((i) => i.purpose.includes(" "))).toBe(false);
  });
  it("iOS gets the dark status bar and the 180 touch icon; the page covers the notch area (viewport-fit cover)", () => {
    const l = read("app/layout.tsx");
    expect(l).toContain('statusBarStyle: "black"');
    expect(l).toContain("/icons/icon-180.png");
    expect(l).toContain('viewportFit: "cover"');
    expect(l).toContain('themeColor: "#141417"');
  });
  it("every sticky header runs through the notch: its own background up to the edge, its content below it", () => {
    for (const f of ["components/athlete/AppNav.tsx", "components/coach/CoachNav.tsx", "components/demo/DemoShell.tsx", "app/welcome/page.tsx"]) {
      const s = read(f);
      expect(s).toContain("mt-[calc(env(safe-area-inset-top,0px)_*_-1)]");
      expect(s).toContain("pt-[env(safe-area-inset-top,0px)]");
    }
    expect(read("app/globals.css")).toContain("padding-top: env(safe-area-inset-top, 0px)");
  });
});
