/**
 * When a session started: the one source for its running time (the logger's clock, Today's Resume) and for the length
 * saved when it is finished. Never a counter on the phone: a counter stops when the app is in the background or the
 * phone is locked, and starts again from zero when iOS reloads the page.
 *
 * The stored start is the session row's `createdAt`: the row is created by the first saved set (lib/actions/athlete
 * saveSet), so it is the moment the first set was logged. If a real `startedAt` column is added later, change
 * STARTED_AT below and nothing else.
 *
 * Pure: no I/O. Safe on the client.
 */

/** The WorkoutLog column that holds a session's start. */
export const STARTED_AT = "createdAt" as const;

/** Spread into a WorkoutLog `select` to read the start. */
export const STARTED_AT_SELECT = { [STARTED_AT]: true } as const;

/** The start of a session row read with STARTED_AT_SELECT. */
export const startedAtOf = (log: { [STARTED_AT]: Date }): Date => log[STARTED_AT];

const MINUTE = 60_000;

/** Whole minutes from the start to `end` (a tap on Finish), at least 1. What the logger sends when Finish is tapped. */
export function minutesBetween(startedAt: string | Date, end: number): number {
  const t = typeof startedAt === "string" ? Date.parse(startedAt) : startedAt.getTime();
  if (!Number.isFinite(t)) return 1;
  return Math.max(1, Math.round((end - t) / MINUTE));
}

/** The longest a session's saved length can be (the same cap the finish has always had). */
export const MAX_SESSION_MIN = 600;

/**
 * The length the server stores on the first finish. The phone sends minutes from the stored start to the tap (so a finish
 * queued offline keeps its real end); the server keeps them unless they are impossible: never more than the time since
 * the stored start by the server's own clock (a phone clock that runs fast can't make a session longer than it was), never
 * under a minute, never over the cap. With nothing sent (or junk), the server's own count from the start to now.
 */
export function finishMinutes(sent: number | null | undefined, startedAt: Date, now: Date): number {
  const most = Math.min(MAX_SESSION_MIN, minutesBetween(startedAt, now.getTime()));
  if (sent == null || !Number.isFinite(sent) || sent <= 0) return most;
  return Math.min(most, Math.max(1, Math.round(sent)));
}
