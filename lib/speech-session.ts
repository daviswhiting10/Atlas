/**
 * Dictation that stays open until the person taps stop. The browser ends a recognition on a pause (Safari on iOS does it even
 * with continuous on), so the hook restarts it at once and keeps what was said. These are the pure rules; the hook is
 * hooks/use-speech-recognition.ts. Pure: no DOM.
 */

/** Silence this long, with nothing said, stops the dictation by itself (a mic left open on a table). */
export const SAFETY_SILENCE_MS = 120_000;
/** A recognition that ends sooner than this with nothing heard counts as a quick end (it is not listening). */
export const QUICK_END_MS = 700;
/** This many quick ends in a row: the browser will not keep listening, so stop and say so instead of looping. */
export const MAX_QUICK_ENDS = 4;
/** After a quick end, wait this long before starting again (a pause between restarts, never a tight loop). */
export const BACKOFF_MS = 350;

/** The text so far: what was committed, then what the live recognition has. One space between; none doubled. */
export function joinSpeech(...parts: string[]): string {
  return parts.map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean).join(" ");
}

/** The transcript of one recognition's results (finals and the interim one), in order. */
export function transcriptOf(results: ArrayLike<ArrayLike<{ transcript: string }>>): string {
  return joinSpeech(...Array.from(results).map((r) => r[0]?.transcript ?? ""));
}

export type EndState = {
  /** The person tapped stop, or the page is being left. */
  stopRequested: boolean;
  /** An error that no restart can fix (the mic is blocked, none is there). */
  fatal: boolean;
  /** Ms since anything was said (or since listening began). */
  silentMs: number;
  /** How long this recognition lived, and whether it heard anything. */
  livedMs: number;
  heard: boolean;
  /** Quick ends in a row before this one. */
  quickEnds: number;
};

export type EndDecision = { kind: "finish"; reason: "tapped" | "fatal" | "silence" | "stuck" } | { kind: "restart"; afterMs: number; quickEnds: number };

/** What to do when the browser ends a recognition: restart at once, unless the person stopped it or it cannot go on. */
export function onEnd(s: EndState): EndDecision {
  if (s.stopRequested) return { kind: "finish", reason: "tapped" };
  if (s.fatal) return { kind: "finish", reason: "fatal" };
  if (s.silentMs >= SAFETY_SILENCE_MS) return { kind: "finish", reason: "silence" };
  const quick = !s.heard && s.livedMs < QUICK_END_MS;
  const quickEnds = quick ? s.quickEnds + 1 : 0;
  if (quickEnds >= MAX_QUICK_ENDS) return { kind: "finish", reason: "stuck" };
  return { kind: "restart", afterMs: quick ? BACKOFF_MS : 0, quickEnds };
}
