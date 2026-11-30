/**
 * Self-serve coaches (signed up on /start/coach): the limits, in one place, and the pure rules that read them.
 * Coaches made any other way (the owner, Thomas, anyone set up by hand) have no limits at all.
 * Nothing here touches the database, so it is tested on its own (self-serve-rules.test.ts).
 */

/** Davis can change these. */
export const SELF_SERVE = {
  /** Real clients a self-serve coach may have (the sample client is not counted; churned clients are not counted). */
  freeClients: 3,
  /** AI calls per account per rolling 24 hours, across every AI feature. ATLAS_AI_DAILY_CAP overrides it. */
  aiCallsPerDay: 25,
  /** New self-serve coaches across everyone in an hour: a backstop on cost (each writes a sample client's month of sessions). */
  signupsPerHour: 30,
} as const;

/** The AuditLog row a sign-up writes (tool = this): what marks a workspace as self-serve. No schema change. */
export const SIGNUP_MARK = "coach_signup";

export const DAY_MS = 86_400_000;

/** "3 of 3 clients": the roster, the dashboard and the refusal all say it the same way. */
export const clientCountLine = (used: number, limit: number = SELF_SERVE.freeClients) => `${Math.min(used, limit)} of ${limit} clients`;

/** GET/POST /api/clients carry a self-serve coach's count as "used/limit" in this header (absent: no limit). */
export const ROOM_HEADER = "x-client-room";
export const roomHeader = (room: { used: number; limit: number }) => `${room.used}/${room.limit}`;
export function readRoom(value: string | null): { used: number; limit: number } | null {
  const m = value?.match(/^(\d+)\/(\d+)$/);
  return m ? { used: Number(m[1]), limit: Number(m[2]) } : null;
}

/** May one more client be added? */
export const roomForClient = (used: number, limit: number = SELF_SERVE.freeClients) => used < limit;

/** Shown when Add Client (or an import, a new client from intake, or a churned client made active again) is refused. */
export const clientLimitMessage = (limit: number = SELF_SERVE.freeClients) => `${clientCountLine(limit, limit)}. That's the limit for now.`;

/** The day's AI cap: the env override when it is a whole number of 0 or more, otherwise the default. */
export function aiCapFrom(env: Record<string, string | undefined> = process.env): number {
  const raw = env.ATLAS_AI_DAILY_CAP?.trim();
  if (raw && /^\d+$/.test(raw)) return Number(raw);
  return SELF_SERVE.aiCallsPerDay;
}

/** Is this call over the cap? `used` counts the calls in the last 24 hours. */
export const overAICap = (used: number, cap: number) => used >= cap;

/** A /start guest (an account with no email or password) gets this many AI calls per rolling 24 hours, on top of the per-IP limit on new guests. */
export const GUEST_AI_PER_DAY = 5;

export const aiCapMessage = (cap: number) => `That's today's ${cap} AI requests. More tomorrow.`;

/** Refused: the client limit. Callers show `message` as it is. */
export class ClientLimitError extends Error {
  readonly status = 403;
  constructor(limit: number = SELF_SERVE.freeClients) {
    super(clientLimitMessage(limit));
  }
}

/** Refused: the day's AI cap. Callers show `message` as it is. */
export class AICapError extends Error {
  readonly status = 429;
  constructor(cap: number) {
    super(aiCapMessage(cap));
  }
}

/** Pure: is the coach sign-up full? `ipWaitMs`: how long this connection must still wait (0 = go ahead). */
export const signupBusy = (signupsLastHour: number, ipWaitMs: number, perHour: number = SELF_SERVE.signupsPerHour) => signupsLastHour >= perHour || ipWaitMs > 0;

export const SIGNUP_BUSY = "Too many sign-ups right now. Try again in an hour.";
