import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
describe("the password field's eye, and a password manager's fill", () => {
  it("every password field is the shared one, with a show/hide eye that starts hidden", () => {
    const a = read("components/athlete/account.tsx");
    expect(a).toContain("export function PasswordInput");
    expect(a).toContain('type={shown ? "text" : "password"}');
    expect(a).toContain("useState(false)");
    expect(a).toContain('aria-label={shown ? "Hide password" : "Show password"}');
    for (const f of ["app/(auth)/login/page.tsx", "components/auth/password-forms.tsx", "components/athlete/account.tsx"]) {
      expect(read(f), f).not.toMatch(/<input[^>]*type="password"/);
    }
    expect(read("app/(auth)/login/page.tsx")).toContain("<PasswordInput");
    expect(read("components/auth/password-forms.tsx")).toContain("<PasswordInput");
  });
  it("the field is uncontrolled (a re-render can't clear a filled value) and sign-in reads the fields at submit, in its own words", () => {
    const a = read("components/athlete/account.tsx");
    expect(a).toContain("defaultValue={value as string | undefined}");
    const l = read("app/(auth)/login/page.tsx");
    expect(l).toContain("new FormData(e.currentTarget)");
    expect(l).toContain("noValidate");
    expect(l).toContain('"Enter your password."');
    expect(l).not.toMatch(/PasswordInput[^>]*required/);
  });
});
