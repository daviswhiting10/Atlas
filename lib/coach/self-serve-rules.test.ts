import { describe, expect, it, vi } from "vitest";

// throttle.ts opens the database client on import; these tests only use its pure afterEvent.
vi.mock("@/lib/db/client", () => ({ prisma: {} }));
import { afterEvent, POLICIES, type Row } from "@/lib/auth/throttle";
import { AICapError, ClientLimitError, SELF_SERVE, readRoom, roomHeader, aiCapFrom, aiCapMessage, clientCountLine, clientLimitMessage, overAICap, roomForClient, signupBusy } from "./self-serve-rules";

describe("the client limit", () => {
  it("has room for the first 3 and none for a 4th", () => {
    expect(SELF_SERVE.freeClients).toBe(3);
    expect([0, 1, 2].map((n) => roomForClient(n))).toEqual([true, true, true]);
    expect(roomForClient(3)).toBe(false);
    expect(roomForClient(7)).toBe(false);
  });
  it("says it one way: \"3 of 3 clients\", never more than the limit", () => {
    expect(clientCountLine(0)).toBe("0 of 3 clients");
    expect(clientCountLine(3)).toBe("3 of 3 clients");
    expect(clientCountLine(5)).toBe("3 of 3 clients");
    expect(clientLimitMessage()).toBe("3 of 3 clients. That's the limit for now.");
    expect(new ClientLimitError().message).toBe(clientLimitMessage());
    expect(new ClientLimitError().status).toBe(403);
  });
});

describe("the roster's header", () => {
  it("round-trips \"used/limit\" and reads anything else as no limit", () => {
    expect(readRoom(roomHeader({ used: 2, limit: 3 }))).toEqual({ used: 2, limit: 3 });
    for (const bad of [null, "", "2", "2/", "a/3", "2/3/4"]) expect(readRoom(bad)).toBeNull();
  });
});

describe("the AI cap", () => {
  it("defaults to SELF_SERVE.aiCallsPerDay; ATLAS_AI_DAILY_CAP overrides it with a whole number", () => {
    expect(aiCapFrom({})).toBe(SELF_SERVE.aiCallsPerDay);
    expect(aiCapFrom({ ATLAS_AI_DAILY_CAP: "2" })).toBe(2);
    expect(aiCapFrom({ ATLAS_AI_DAILY_CAP: " 0 " })).toBe(0);
    for (const bad of ["", "abc", "-1", "2.5", "1e3"]) expect(aiCapFrom({ ATLAS_AI_DAILY_CAP: bad })).toBe(SELF_SERVE.aiCallsPerDay);
  });
  it("refuses the call that would go past the cap, not the last one under it", () => {
    expect(overAICap(24, 25)).toBe(false);
    expect(overAICap(25, 25)).toBe(true);
    expect(overAICap(0, 0)).toBe(true);
  });
  it("says it plainly, as a 429", () => {
    expect(aiCapMessage(25)).toBe("That's today's 25 AI requests. More tomorrow.");
    expect(new AICapError(2).status).toBe(429);
    expect(new AICapError(2).message).toBe(aiCapMessage(2));
  });
});

describe("the sign-up limit", () => {
  it("is busy at the hourly cap or while this connection must wait", () => {
    expect(signupBusy(0, 0)).toBe(false);
    expect(signupBusy(SELF_SERVE.signupsPerHour - 1, 0)).toBe(false);
    expect(signupBusy(SELF_SERVE.signupsPerHour, 0)).toBe(true);
    expect(signupBusy(0, 1)).toBe(true);
  });
  it("lets one connection make 3 coaches an hour, then waits for the window to end", () => {
    const start = new Date("2026-11-29T12:00:00Z");
    let row: Row | null = null;
    for (let i = 0; i < 3; i++) {
      expect(row?.blockedUntil ?? null).toBeNull();
      row = afterEvent(row, POLICIES.coachSignupIp, new Date(start.getTime() + i * 60_000));
    }
    expect(row!.blockedUntil).toEqual(new Date(start.getTime() + 60 * 60_000));
    // An hour on, the window starts again.
    expect(afterEvent(row, POLICIES.coachSignupIp, new Date(start.getTime() + 61 * 60_000)).blockedUntil).toBeNull();
  });
});
