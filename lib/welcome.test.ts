import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WELCOME_CHOICES } from "./welcome";
import { decide } from "@/lib/auth/route-policy";

describe("/welcome", () => {
  it("one headline and three choices: Look around, Train with it, See how it works", () => {
    expect(WELCOME_CHOICES.map((c) => [c.label, c.href])).toEqual([["Look around", "/demo"], ["Train with it", "/start"], ["See how it works", "/tour"]]);
    const p = readFileSync(new URL("../app/welcome/page.tsx", import.meta.url), "utf8");
    expect(p).toContain("Try Atlas three ways.");
    expect(p).toContain("index: false");
    expect(p).toContain("min-h-[72px]");
  });
  it("signed out, every choice is a public page", () => {
    for (const c of WELCOME_CHOICES) expect(decide(c.href, null)).toEqual({ kind: "next" });
  });
  it("signed in, /demo and /tour open as they are; /start (sign-up) sends them to their own app", () => {
    for (const u of [{ role: "CLIENT", needsPassword: false }, { role: "TRAINER", needsPassword: false }]) {
      expect(decide("/demo", u)).toEqual({ kind: "next" });
      expect(decide("/tour", u)).toEqual({ kind: "next" });
    }
    expect(decide("/start", { role: "CLIENT", needsPassword: false })).toEqual({ kind: "redirect", to: "/today" });
    expect(decide("/start", { role: "TRAINER", needsPassword: false })).toEqual({ kind: "redirect", to: "/dashboard" });
  });
});
