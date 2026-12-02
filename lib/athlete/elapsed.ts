/**
 * Running time of a started workout, from its stored start time: always `now - startedAt`, never a counter that adds
 * a second per tick (a counter stops when the app is in the background or the phone is locked; a clock does not).
 * Pure: the caller passes `now`.
 */

/** Milliseconds since `startedAt` (an ISO instant); 0 before it, or when it isn't a date. */
export function elapsedMs(startedAt: string | null | undefined, now: number): number {
  const t = startedAt ? Date.parse(startedAt) : NaN;
  return Number.isFinite(t) ? Math.max(0, now - t) : 0;
}

/** "13:42", or "1:02:05" from an hour on. Whole seconds, rounded down. */
export function formatElapsed(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
