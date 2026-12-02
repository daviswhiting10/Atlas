import { describe, expect, it } from "vitest";
import { decide, mergeCookieHeader, needsRecheck } from "./route-policy";

const coach = { role: "TRAINER", needsPassword: false };
const athlete = { role: "CLIENT", needsPassword: false };
const go = (to: string) => ({ kind: "redirect", to });
const next = { kind: "next" };

describe("decide: signed out", () => {
  it("lets the public pages through, including the two password pages", () => {
    for (const p of ["/", "/start", "/login", "/error", "/agents", "/forgot-password", "/reset-password", "/invite", "/api/invite/continue", "/demo", "/welcome", "/tour"]) expect(decide(p, null)).toEqual(next);
  });
  it("/welcome and /tour are public, and so are their sub-paths; a look-alike is not", () => {
    expect(decide("/welcome", null)).toEqual(next);
    expect(decide("/tour/anything", null)).toEqual(next);
    expect(decide("/welcomes", null)).toEqual(go("/login"));
    expect(decide("/tour-secret", null)).toEqual(go("/login"));
  });
  it("sends everything else to sign in, and answers APIs with 401", () => {
    expect(decide("/today", null)).toEqual(go("/login"));
    expect(decide("/set-password", null)).toEqual(go("/login"));
    expect(decide("/api/clients", null)).toEqual({ kind: "json", status: 401, error: "Unauthorized" });
  });
  it("opens the coach sign-up (/start/coach) to a visitor", () => {
    expect(decide("/start/coach", null)).toEqual(next);
    expect(decide("/start-coach", null)).toEqual(go("/login"));
  });
  it("doesn't treat a look-alike path as public", () => {
    expect(decide("/login-admin", null)).toEqual(go("/login"));
  });
});

describe("decide: signed in", () => {
  it("lets either role read the shared pages", () => {
    for (const u of [coach, athlete]) for (const p of ["/forgot-password", "/reset-password", "/error", "/agents", "/invite", "/api/invite/continue", "/welcome", "/tour"]) expect(decide(p, u)).toEqual(next);
  });
  it("sends the sign-in pages home", () => {
    expect(decide("/login", coach)).toEqual(go("/dashboard"));
    expect(decide("/login", athlete)).toEqual(go("/today"));
  });
  it("opening the app (\"/\") goes through /launch, which either role may open; nothing else does", () => {
    expect(decide("/", athlete)).toEqual(go("/launch"));
    expect(decide("/", coach)).toEqual(go("/launch"));
    expect(decide("/launch", athlete)).toEqual(next);
    expect(decide("/launch", coach)).toEqual(next);
    // Deep links open themselves: only "/" itself is sent to /launch.
    for (const p of ["/today", "/workouts/abc", "/plan", "/dashboard", "/clients/abc"]) expect(decide(p, coach)).not.toEqual(go("/launch"));
    for (const p of ["/today", "/workouts/abc", "/plan"]) expect(decide(p, athlete)).toEqual(next);
  });
  it("a guest (the demo, trying the app) goes home from \"/\" as before, and never through /launch", () => {
    const guest = { ...athlete, guest: true };
    expect(decide("/", guest)).toEqual(go("/today"));
    expect(decide("/launch", guest)).toEqual(go("/today"));
  });
  it("signed out, /launch is the sign-in page; the set-password step comes first", () => {
    expect(decide("/launch", null)).toEqual(go("/login"));
    expect(decide("/launch", { ...athlete, needsPassword: true })).toEqual(go("/set-password"));
  });
  it("sends a signed-in visitor on the coach sign-up home, whatever the role", () => {
    expect(decide("/start/coach", coach)).toEqual(go("/dashboard"));
    expect(decide("/start/coach", athlete)).toEqual(go("/today"));
  });
  it("keeps athletes in the athlete app (and /api/mcp)", () => {
    expect(decide("/today", athlete)).toEqual(next);
    expect(decide("/clients", athlete)).toEqual(go("/today"));
    expect(decide("/api/mcp", athlete)).toEqual(next);
    expect(decide("/api/clients", athlete)).toEqual({ kind: "json", status: 403, error: "Forbidden" });
  });
  it("opens exactly one API route to athletes: their own plan import (and not to guests)", () => {
    expect(decide("/api/athlete/plan-import", athlete)).toEqual(next);
    for (const p of ["/api/athlete", "/api/athlete/plan-import/x", "/api/athlete/other", "/api/programs", "/api/ai/program-import"]) {
      expect(decide(p, athlete)).toEqual({ kind: "json", status: 403, error: "Forbidden" });
    }
    expect(decide("/api/athlete/plan-import", { ...athlete, guest: true })).toEqual({ kind: "json", status: 403, error: "Not available in the demo" });
    expect(decide("/api/athlete/plan-import", null)).toEqual({ kind: "json", status: 401, error: "Unauthorized" });
    // The library's import reads a file too (an AI call): not for the demo.
    expect(decide("/api/programs/import", { ...coach, guest: true })).toEqual({ kind: "json", status: 403, error: "Not available in the demo" });
    expect(decide("/api/programs/import", coach)).toEqual(next);
    // Today's "What did you do?" read: athletes, coaches and /start guests, not a path under it.
    expect(decide("/api/sessions/from-prompt", athlete)).toEqual(next);
    expect(decide("/api/sessions/from-prompt", coach)).toEqual(next);
    expect(decide("/api/sessions/from-prompt/x", athlete)).toEqual({ kind: "json", status: 403, error: "Forbidden" });
    // A /start guest may use it (the route caps them at 5 AI calls a day).
    expect(decide("/api/sessions/from-prompt", { ...athlete, guest: true })).toEqual(next);
    expect(decide("/api/sessions/from-prompt", null)).toEqual({ kind: "json", status: 401, error: "Unauthorized" });
  });
  it("lets both roles open goals: Start a goal and a goal's chapter", () => {
    for (const u of [coach, athlete]) for (const p of ["/goals/new", "/goals/clx9abc123", "/goals"]) expect(decide(p, u)).toEqual(next);
  });
  it("lets both roles open a challenge (the Home chip and You's list link there; a failed one offers Start again)", () => {
    for (const u of [coach, athlete]) for (const p of ["/challenges/clx9abc123"]) expect(decide(p, u)).toEqual(next);
    expect(decide("/challengesx", athlete)).toEqual(go("/today"));
  });
  it("opens goals and nothing else to athletes: look-alikes, the coach side and every API stay closed", () => {
    for (const p of ["/goalsx", "/goals-admin", "/goal", "/clients", "/clients/abc/goals", "/programs", "/log", "/inbox", "/exercises", "/intake", "/settings", "/sessions", "/leads", "/outreach"]) {
      expect(decide(p, athlete)).toEqual(go("/today"));
    }
    expect(decide("/api/goals", athlete)).toEqual({ kind: "json", status: 403, error: "Forbidden" });
    expect(decide("/api/clients", athlete)).toEqual({ kind: "json", status: 403, error: "Forbidden" });
    expect(decide("/api/mcp", athlete)).toEqual(next);
  });
  it("is unchanged for a signed-out visitor: goals still need sign-in", () => {
    expect(decide("/goals/new", null)).toEqual(go("/login"));
    expect(decide("/goals/clx9abc123", null)).toEqual(go("/login"));
  });
  it("sends anyone who doesn't need the step away from /set-password", () => {
    expect(decide("/set-password", coach)).toEqual(go("/dashboard"));
    expect(decide("/set-password", athlete)).toEqual(go("/today"));
  });
});

describe("decide: the set-password step", () => {
  const coachStep = { ...coach, needsPassword: true };
  const athleteStep = { ...athlete, needsPassword: true };

  it("sends every page to /set-password, for either role", () => {
    for (const u of [coachStep, athleteStep]) {
      for (const p of ["/", "/login", "/today", "/log", "/clients/abc", "/you/settings", "/goals/new"]) expect(decide(p, u)).toEqual(go("/set-password"));
    }
  });
  it("lets the step itself through, for athletes too", () => {
    expect(decide("/set-password", athleteStep)).toEqual(next);
    expect(decide("/set-password", coachStep)).toEqual(next);
  });
  it("leaves APIs and the shared pages alone", () => {
    expect(decide("/api/mcp", athleteStep)).toEqual(next);
    expect(decide("/api/clients", coachStep)).toEqual(next);
    expect(decide("/error", athleteStep)).toEqual(next);
    expect(decide("/reset-password", athleteStep)).toEqual(next);
  });
});

describe("needsRecheck", () => {
  const now = Date.parse("2026-11-15T10:00:00Z");
  it("re-checks a cookie that has never been checked (sessions from before the deploy)", () => {
    expect(needsRecheck(undefined, now)).toBe(true);
    expect(needsRecheck("123", now)).toBe(true);
  });
  it("re-checks after 10 minutes, not before", () => {
    expect(needsRecheck(now - 10 * 60_000, now)).toBe(false);
    expect(needsRecheck(now - 10 * 60_000 - 1, now)).toBe(true);
    expect(needsRecheck(now - 1000, now)).toBe(false);
  });
});

describe("mergeCookieHeader", () => {
  const now = Date.parse("2026-11-15T10:00:00Z");

  it("replaces a refreshed cookie and keeps the others", () => {
    const out = mergeCookieHeader("theme=dark; authjs.session-token=OLD", ["authjs.session-token=NEW; Path=/; HttpOnly; SameSite=Lax; Expires=Fri, 14 May 2027 10:00:00 GMT"], now);
    expect(out).toBe("theme=dark; authjs.session-token=NEW");
  });

  it("drops cookies the response clears (a signed-out session)", () => {
    const out = mergeCookieHeader("theme=dark; authjs.session-token=OLD", ["authjs.session-token=; Path=/; Max-Age=0"], now);
    expect(out).toBe("theme=dark");
    expect(mergeCookieHeader("a=1; b=2", ["b=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT"], now)).toBe("a=1");
  });

  it("handles a session split into chunks becoming one cookie", () => {
    const out = mergeCookieHeader("authjs.session-token.0=A; authjs.session-token.1=B", [
      "authjs.session-token=WHOLE; Path=/",
      "authjs.session-token.0=; Max-Age=0",
      "authjs.session-token.1=; Max-Age=0",
    ], now);
    expect(out).toBe("authjs.session-token=WHOLE");
  });

  it("keeps values that contain '='", () => {
    expect(mergeCookieHeader("", ["t=abc==; Path=/"], now)).toBe("t=abc==");
  });
});

describe("decide: guests and the demo", () => {
  const demoCoach = { role: "TRAINER", needsPassword: false, guest: true };
  const guestAthlete = { role: "CLIENT", needsPassword: false, guest: true };
  const no = { kind: "json", status: 403, error: "Not available in the demo" };
  it("can't send an invite, call AI, upload, or reach outreach, leads or MCP", () => {
    for (const p of ["/api/clients/abc/invite", "/api/clients/abc/erase", "/api/clients/abc/plan-from-sheet", "/api/ai/program-generate", "/api/ai", "/api/exercise-media/upload", "/api/outreach", "/api/leads/x", "/api/mcp"]) expect(decide(p, demoCoach)).toEqual(no);
    expect(decide("/api/mcp", guestAthlete)).toEqual(no);
  });
  it("keeps everything else in their own workspace", () => {
    expect(decide("/api/clients", demoCoach)).toEqual(next);
    expect(decide("/api/clients/abc", demoCoach)).toEqual(next);
    expect(decide("/api/programs", demoCoach)).toEqual(next);
    expect(decide("/log", demoCoach)).toEqual(next);
    expect(decide("/today", demoCoach)).toEqual(next);
  });
  it("leaves real accounts alone", () => {
    expect(decide("/api/clients/abc/invite", coach)).toEqual(next);
    expect(decide("/api/ai/program-generate", coach)).toEqual(next);
  });
});

describe("a token-authenticated MCP call passes the middleware (the route checks the token)", () => {
  it("only /api/mcp with a Bearer header", async () => {
    const { bearerToMcp } = await import("./route-policy");
    expect(bearerToMcp("/api/mcp", "Bearer atlas_pat_abc")).toBe(true);
    expect(bearerToMcp("/api/mcp", "bearer atlas_pat_abc")).toBe(true);
    expect(bearerToMcp("/api/mcp", null)).toBe(false);
    expect(bearerToMcp("/api/mcp", "Bearer ")).toBe(false);
    expect(bearerToMcp("/api/mcp", "Basic abc")).toBe(false);
    expect(bearerToMcp("/api/mcpx", "Bearer atlas_pat_abc")).toBe(false);
    expect(bearerToMcp("/api/clients/x/erase", "Bearer atlas_pat_abc")).toBe(false);
    expect(bearerToMcp("/today", "Bearer atlas_pat_abc")).toBe(false);
  });
});

describe("OAuth for AI apps: its endpoints are open, nothing next to them is", () => {
  it("metadata, register, token and the consent screen pass for anyone, any role, even mid set-password", async () => {
    const { decide } = await import("./route-policy");
    const paths = ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/api/mcp", "/.well-known/oauth-authorization-server", "/oauth/register", "/oauth/token", "/oauth/authorize", "/oauth/decide"];
    const users = [null, { role: "CLIENT", needsPassword: false }, { role: "TRAINER", needsPassword: true }, { role: "CLIENT", needsPassword: false, guest: true }];
    for (const p of paths) for (const u of users) expect(decide(p, u), `${p} ${JSON.stringify(u)}`).toEqual({ kind: "next" });
    // A look-alike stays behind sign-in.
    expect(decide("/.well-known/other", null)).toEqual({ kind: "redirect", to: "/login" });
    expect(decide("/oauthx", null)).toEqual({ kind: "redirect", to: "/login" });
    expect(decide("/api/mcp", null)).toEqual({ kind: "json", status: 401, error: "Unauthorized" });
  });
});
