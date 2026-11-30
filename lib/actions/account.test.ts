import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The session, request headers, email and database, simulated.
const env = vi.hoisted(() => ({
  session: null as null | { user: { id: string; role: string } },
  ip: "203.0.113.9",
  sent: [] as Array<{ to: string; devNote: string }>,
  updates: [] as unknown[],
  sendMs: 0, // how long sending an email takes
}));

// Not a test of the hash: scrypt at 1/128 of the cost (lib/auth/test-scrypt.ts; lib/password.test.ts tests the real one).
vi.mock("crypto", async (real) => (await import("@/lib/auth/test-scrypt")).cheapScrypt(await real()));

vi.mock("@/lib/db/client", async () => ({ prisma: (await import("@/lib/auth/test-db")).fakePrisma }));
vi.mock("next/headers", () => ({ headers: () => new Headers({ "x-forwarded-for": env.ip }) }));
vi.mock("@/lib/auth", () => ({
  auth: async () => env.session,
  unstable_update: async (data: unknown) => {
    env.updates.push(data);
    return null;
  },
}));
vi.mock("@/lib/email", () => ({
  sendEmail: async (msg: { to: string; devNote: string }) => {
    if (env.sendMs) await new Promise((r) => setTimeout(r, env.sendMs));
    env.sent.push(msg);
  },
}));
vi.mock("@/lib/guest", () => ({ GUEST_EMAIL_DOMAIN: "guest.atlas.local", createAthlete: async () => ({}) }));

import { addUser, db, resetDb } from "@/lib/auth/test-db";
import { hashPassword, verifyPassword } from "@/lib/password";
import { stampProof } from "@/lib/auth/proof";
import { SNOOZE_MS } from "@/lib/auth/session-policy";
import { throttleKey } from "@/lib/auth/throttle";
import { hashToken } from "@/lib/auth/reset";
import { requestPasswordReset, resetPassword, saveGuestAccount, setAccountPassword, snoozePasswordStep } from "./account";

const GOOD = "blue kettle on the stove";
let oldHash = "";
let testNo = 0;

beforeEach(async () => {
  resetDb();
  env.session = null;
  env.ip = `203.0.113.${++testNo}`; // each test from its own connection (the sign-up limiter is in memory)
  env.sent.length = 0;
  env.updates.length = 0;
  env.sendMs = 0;
  oldHash ||= await hashPassword("the old one, long enough");
});

// A reset request always takes 1.5 s, padded with a timer (so the time doesn't tell whether an
// account exists). Tests that ask for one run on fake time and move the clock on instead of waiting.
const RESET_REQUEST_MS = 1500;
const fakeTime = () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "Date"] }));
  afterEach(() => void vi.useRealTimers());
};
async function request(email: string) {
  const answer = requestPasswordReset({ email });
  await vi.advanceTimersByTimeAsync(RESET_REQUEST_MS);
  return answer;
}

const tokenFrom = (devNote: string) => new URL(devNote.replace(/^Link\s*:\s*/, "")).searchParams.get("token")!;

describe("requestPasswordReset", () => {
  fakeTime();

  it("sends a link to an existing account", async () => {
    addUser({ id: "u1", email: "sam@example.com", passwordHash: oldHash });
    expect(await request(" Sam@Example.com ")).toEqual({ ok: true });
    expect(env.sent).toHaveLength(1);
    expect(env.sent[0].to).toBe("sam@example.com");
    expect(db.resets).toHaveLength(1);
    expect(db.resets[0].tokenHash).toBe(hashToken(tokenFrom(env.sent[0].devNote)));
  });

  it("gives the same answer, and sends nothing, for unknown and guest addresses", async () => {
    addUser({ id: "g1", email: "g-1@guest.atlas.local" });
    expect(await request("nobody@example.com")).toEqual({ ok: true });
    expect(await request("g-1@guest.atlas.local")).toEqual({ ok: true });
    expect(env.sent).toHaveLength(0);
    expect(db.resets).toHaveLength(0);
  });

  it("also sends to link-only and Google accounts (they're offered a password)", async () => {
    addUser({ id: "u1", email: "link@example.com" });
    addUser({ id: "u2", email: "goog@example.com", google: true });
    await request("link@example.com");
    await request("goog@example.com");
    expect(env.sent.map((m) => m.to)).toEqual(["link@example.com", "goog@example.com"]);
  });

  it("answers at the same moment whether or not the account exists, even when sending is slow", async () => {
    addUser({ id: "u1", email: "sam@example.com" });
    addUser({ id: "g1", email: "g-1@guest.atlas.local" });
    env.sendMs = 400;
    for (const email of ["sam@example.com", "nobody@example.com", "g-1@guest.atlas.local"]) {
      let answered = false;
      const answer = requestPasswordReset({ email }).then((r) => ((answered = true), r));
      await vi.advanceTimersByTimeAsync(RESET_REQUEST_MS - 1);
      expect(answered, email).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(answered, email).toBe(true);
      expect(await answer).toEqual({ ok: true });
    }
    expect(env.sent.map((m) => m.to)).toEqual(["sam@example.com"]); // the slow send was inside the 1.5 s, not on top of it
  });

  it("stops after 3 an hour for one address, with the same answer", async () => {
    addUser({ id: "u1", email: "sam@example.com" });
    for (let i = 0; i < 4; i++) expect(await request("sam@example.com")).toEqual({ ok: true });
    expect(env.sent).toHaveLength(3);
  });

  it("says so when the address isn't an address", async () => {
    expect(await requestPasswordReset({ email: "nope" })).toEqual({ ok: false, error: "That doesn't look like an email address." });
  });
});

describe("resetPassword", () => {
  fakeTime();

  async function linkFor(email: string) {
    await request(email);
    return tokenFrom(env.sent.at(-1)!.devNote);
  }

  it("saves the new password, stamps it, and returns the email to sign in with", async () => {
    addUser({ id: "u1", email: "sam@example.com", passwordHash: oldHash, passwordPromptAfter: new Date("2030-01-01") });
    const token = await linkFor("sam@example.com");
    const res = await resetPassword({ token, password: GOOD });
    expect(res).toEqual({ ok: true, email: "sam@example.com" });
    const u = db.users.get("u1")!;
    expect(await verifyPassword(GOOD, u.passwordHash)).toBe(true);
    expect(u.passwordChangedAt).toBeInstanceOf(Date); // every older session is signed out
    expect(u.passwordPromptAfter).toBeNull();
  });

  it("warns about a weak-looking password without using up the link; the person can use it anyway; the worst are always refused", async () => {
    addUser({ id: "u1", email: "sam@example.com", passwordHash: oldHash });
    const token = await linkFor("sam@example.com");
    expect(await resetPassword({ token, password: "football123" })).toEqual({ ok: false, weak: true, error: "This looks easy to guess." });
    expect(await resetPassword({ token, password: "1234567890" })).toEqual({ ok: false, weak: true, error: "This looks easy to guess." }); // even the most common: a warning
    expect(await resetPassword({ token, password: "short" })).toMatchObject({ ok: false, error: expect.stringMatching(/at least 10/) });
    expect(db.users.get("u1")!.passwordHash).toBe(oldHash);
    // "Use it anyway": the very same weak-looking password is accepted, and the link is used up only now.
    expect(await resetPassword({ token, password: "football123", allowWeak: true })).toMatchObject({ ok: true });
    expect(db.users.get("u1")!.passwordHash).not.toBe(oldHash);
  });

  it("refuses the same link a second time", async () => {
    addUser({ id: "u1", email: "sam@example.com" });
    const token = await linkFor("sam@example.com");
    expect(await resetPassword({ token, password: GOOD })).toMatchObject({ ok: true });
    const again = await resetPassword({ token, password: "another long passphrase" });
    expect(again).toMatchObject({ ok: false, expired: true });
    expect(await verifyPassword(GOOD, db.users.get("u1")!.passwordHash)).toBe(true);
  });

  it("refuses an older link once a newer one was asked for", async () => {
    addUser({ id: "u1", email: "sam@example.com" });
    const first = await linkFor("sam@example.com");
    const second = await linkFor("sam@example.com");
    expect(await resetPassword({ token: first, password: GOOD })).toMatchObject({ ok: false, expired: true });
    expect(await resetPassword({ token: second, password: GOOD })).toMatchObject({ ok: true });
  });

  it("leaves the link unused if saving the password fails", async () => {
    addUser({ id: "u1", email: "sam@example.com", passwordHash: oldHash });
    const token = await linkFor("sam@example.com");
    db.failNextTransaction = true;
    await expect(resetPassword({ token, password: GOOD })).rejects.toThrow();
    expect(db.users.get("u1")!.passwordHash).toBe(oldHash);
    expect(await resetPassword({ token, password: GOOD })).toMatchObject({ ok: true });
  });

  it("clears the address's sign-in limits afterwards", async () => {
    addUser({ id: "u1", email: "sam@example.com" });
    const token = await linkFor("sam@example.com");
    const keys = [throttleKey("signinEmail", "sam@example.com"), throttleKey("signinEmailIp", "sam@example.com", env.ip), throttleKey("changeUser", "u1")];
    for (const key of keys) db.throttle.set(key, { key, count: 30, windowStart: new Date(), blockedUntil: new Date(Date.now() + 600_000), updatedAt: new Date() });
    await resetPassword({ token, password: GOOD });
    for (const key of keys) expect(db.throttle.has(key)).toBe(false);
  });

  it("refuses junk tokens", async () => {
    expect(await resetPassword({ token: "nope", password: GOOD })).toMatchObject({ ok: false, expired: true });
    expect(await resetPassword({ token: undefined as never, password: GOOD })).toMatchObject({ ok: false, expired: true });
  });
});

describe("setAccountPassword", () => {
  it("needs a session", async () => {
    expect(await setAccountPassword({ password: GOOD })).toEqual({ ok: false, error: "Sign in first." });
  });

  it("sets a first password without a new stamp, so other devices stay signed in", async () => {
    addUser({ id: "u1", email: "sam@example.com", passwordPromptAfter: new Date("2030-01-01") });
    env.session = { user: { id: "u1", role: "CLIENT" } };
    expect(await setAccountPassword({ password: GOOD })).toEqual({ ok: true });
    const u = db.users.get("u1")!;
    expect(await verifyPassword(GOOD, u.passwordHash)).toBe(true);
    expect(u.passwordPromptAfter).toBeNull();
    expect(u.passwordChangedAt).toBeNull();
    expect(env.updates).toEqual([{}]); // this session re-reads the account, so the step lets go
  });

  it("warns about a weak-looking password and saves nothing until the person says to use it anyway", async () => {
    addUser({ id: "u1", email: "jordanlee@example.com" });
    env.session = { user: { id: "u1", role: "TRAINER" } };
    expect(await setAccountPassword({ password: "football123" })).toEqual({ ok: false, weak: true, error: "This looks easy to guess." });
    expect(await setAccountPassword({ password: "aaaaaaaaaaaa" })).toMatchObject({ ok: false, weak: true });
    expect(await setAccountPassword({ password: "7391846205" })).toMatchObject({ ok: false, weak: true });
    expect(db.users.get("u1")!.passwordHash).toBeNull();
    expect(await setAccountPassword({ password: "football123", allowWeak: true })).toEqual({ ok: true });
    expect(db.users.get("u1")!.passwordHash).not.toBeNull();
  });
  it("only the 10-character minimum blocks, even with 'use it anyway'; the most common passwords are a warning; the email is ignored", async () => {
    addUser({ id: "u1", email: "jordanlee@example.com" });
    env.session = { user: { id: "u1", role: "TRAINER" } };
    expect(await setAccountPassword({ password: "abc", allowWeak: true })).toMatchObject({ ok: false, error: expect.stringMatching(/at least 10/) });
    expect(await setAccountPassword({ password: "qwertyuiop" })).toEqual({ ok: false, weak: true, error: "This looks easy to guess." });
    expect(db.users.get("u1")!.passwordHash).toBeNull();
    expect(await setAccountPassword({ password: "qwertyuiop", allowWeak: true })).toEqual({ ok: true });
    db.users.get("u1")!.passwordHash = null;
    // Containing the email's name is no longer a rule at all: no warning, no refusal.
    expect(await setAccountPassword({ password: "jordanlee-squats-2026" })).toEqual({ ok: true });
  });

  it("needs the current password to change one, and counts wrong ones: 5 free, then a wait", async () => {
    addUser({ id: "u1", email: "sam@example.com", passwordHash: oldHash });
    env.session = { user: { id: "u1", role: "TRAINER" } };
    for (let i = 0; i < 6; i++) expect(await setAccountPassword({ password: GOOD, current: "wrong" })).toEqual({ ok: false, error: "Your current password isn't right." });
    // The 6th wrong one started a wait: now even the right one has to wait.
    expect(await setAccountPassword({ password: GOOD, current: "the old one, long enough" })).toEqual({ ok: false, error: "Too many wrong tries. Try again in 1 min." });
    expect(db.users.get("u1")!.passwordHash).toBe(oldHash);
  });

  it("changes it with the right current password", async () => {
    addUser({ id: "u1", email: "sam@example.com", passwordHash: oldHash });
    env.session = { user: { id: "u1", role: "TRAINER" } };
    expect(await setAccountPassword({ password: GOOD, current: "the old one, long enough" })).toEqual({ ok: true });
    const u = db.users.get("u1")!;
    expect(await verifyPassword(GOOD, u.passwordHash)).toBe(true);
    // A change stamps the password (signing out other devices) and renews this session with a proof.
    expect(u.passwordChangedAt).toBeInstanceOf(Date);
    expect(env.updates).toEqual([{ pwProof: stampProof("u1", u.passwordChangedAt!.getTime()) }]);
  });

  it("refuses guest accounts", async () => {
    addUser({ id: "g1", email: "g-1@guest.atlas.local" });
    env.session = { user: { id: "g1", role: "CLIENT" } };
    expect(await setAccountPassword({ password: GOOD })).toEqual({ ok: false, error: "Save your account with an email first." });
  });
});

describe("saveGuestAccount", () => {
  it("gives the guest an email and password, and renews the session at once (no signing in again)", async () => {
    addUser({ id: "g1", email: "g-1@guest.atlas.local" });
    env.session = { user: { id: "g1", role: "CLIENT" } };
    expect(await saveGuestAccount({ email: "sam@example.com", password: GOOD })).toEqual({ ok: true });
    const u = db.users.get("g1")!;
    expect(u.email).toBe("sam@example.com");
    expect(await verifyPassword(GOOD, u.passwordHash!)).toBe(true);
    // The update makes the JWT re-read the account, so the cookie stops carrying the guest address.
    expect(env.updates).toEqual([{}]);
  });

  it("refuses an account that is already saved, and leaves the session alone", async () => {
    addUser({ id: "u1", email: "sam@example.com", passwordHash: oldHash });
    env.session = { user: { id: "u1", role: "CLIENT" } };
    expect(await saveGuestAccount({ email: "other@example.com", password: GOOD })).toEqual({ ok: false, error: "This account is already saved." });
    expect(env.updates).toEqual([]);
  });
});

describe("snoozePasswordStep", () => {
  it("lets an account from before the step wait 7 days, and refreshes the session", async () => {
    addUser({ id: "u1", email: "sam@example.com", createdAt: new Date("2026-05-13T00:00:00Z") });
    env.session = { user: { id: "u1", role: "TRAINER" } };
    const t = Date.now();
    expect(await snoozePasswordStep()).toEqual({ ok: true });
    const until = db.users.get("u1")!.passwordPromptAfter!.getTime();
    expect(until - t).toBeGreaterThanOrEqual(SNOOZE_MS - 1000);
    expect(until - t).toBeLessThanOrEqual(SNOOZE_MS + 1000);
    expect(env.updates).toHaveLength(1);
  });

  it("lets an account created since the step shipped skip once, never twice", async () => {
    addUser({ id: "u1", email: "new@example.com", createdAt: new Date("2026-11-16T00:00:00Z") });
    env.session = { user: { id: "u1", role: "CLIENT" } };
    expect(await snoozePasswordStep()).toEqual({ ok: true });
    const first = db.users.get("u1")!.passwordPromptAfter!;
    expect(first).toBeInstanceOf(Date);
    // Asking again, even right away or after the 7 days, is refused and changes nothing.
    expect(await snoozePasswordStep()).toEqual({ ok: false, error: "Set a password to go on." });
    db.users.get("u1")!.passwordPromptAfter = new Date(Date.now() - 1000);
    expect(await snoozePasswordStep()).toEqual({ ok: false, error: "Set a password to go on." });
    expect(env.updates).toHaveLength(1);
  });

  it("lets an older account wait again and again", async () => {
    addUser({ id: "u1", email: "sam@example.com", createdAt: new Date("2026-05-13T00:00:00Z"), passwordPromptAfter: new Date(Date.now() - 1000) });
    env.session = { user: { id: "u1", role: "TRAINER" } };
    expect(await snoozePasswordStep()).toEqual({ ok: true });
    expect(await snoozePasswordStep()).toEqual({ ok: true });
  });

  it("needs a session", async () => {
    expect(await snoozePasswordStep()).toEqual({ ok: false, error: "Sign in first." });
  });
});
