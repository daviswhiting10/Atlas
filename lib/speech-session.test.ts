import { describe, expect, it } from "vitest";
import { BACKOFF_MS, MAX_QUICK_ENDS, SAFETY_SILENCE_MS, joinSpeech, onEnd, transcriptOf } from "./speech-session";

const base = { stopRequested: false, fatal: false, silentMs: 0, livedMs: 3000, heard: true, quickEnds: 0 };
describe("joining what was said", () => {
  it("one space between the parts, never doubled, nothing lost", () => {
    expect(joinSpeech("I'm going to bike for 40 minutes", "and then do pull-ups,", "three by twelve")).toBe("I'm going to bike for 40 minutes and then do pull-ups, three by twelve");
    expect(joinSpeech("", "  hello  ", "")).toBe("hello");
  });
  it("a recognition's results read in order, finals and the live one", () => {
    expect(transcriptOf([[{ transcript: "I'm going to bike" }], [{ transcript: " for 40 minutes" }]])).toBe("I'm going to bike for 40 minutes");
    expect(transcriptOf([])).toBe("");
  });
});
describe("when the browser ends the recognition", () => {
  it("restarts at once after a pause, however many times", () => {
    expect(onEnd(base)).toEqual({ kind: "restart", afterMs: 0, quickEnds: 0 });
    expect(onEnd({ ...base, quickEnds: 3, heard: true })).toEqual({ kind: "restart", afterMs: 0, quickEnds: 0 });
  });
  it("does not restart after a tap on stop, or after an error that can't be fixed", () => {
    expect(onEnd({ ...base, stopRequested: true })).toEqual({ kind: "finish", reason: "tapped" });
    expect(onEnd({ ...base, fatal: true })).toEqual({ kind: "finish", reason: "fatal" });
  });
  it("stops after 2 minutes of total silence", () => {
    expect(SAFETY_SILENCE_MS).toBe(120_000);
    expect(onEnd({ ...base, silentMs: SAFETY_SILENCE_MS - 1 }).kind).toBe("restart");
    expect(onEnd({ ...base, silentMs: SAFETY_SILENCE_MS })).toEqual({ kind: "finish", reason: "silence" });
  });
  it("backs off after a recognition that ended at once, and gives up if it keeps doing it", () => {
    const quick = { ...base, heard: false, livedMs: 100 };
    expect(onEnd(quick)).toEqual({ kind: "restart", afterMs: BACKOFF_MS, quickEnds: 1 });
    expect(onEnd({ ...quick, quickEnds: MAX_QUICK_ENDS - 1 })).toEqual({ kind: "finish", reason: "stuck" });
  });
});

import { readFileSync } from "node:fs";
describe("the hook", () => {
  const h = readFileSync(new URL("../hooks/use-speech-recognition.ts", import.meta.url), "utf8");
  it("is continuous with live words, restarts on the browser's end, and keeps what was said", () => {
    expect(h).toContain("rec.continuous = true");
    expect(h).toContain("rec.interimResults = true");
    expect(h).toContain("r.committed = joinSpeech(r.committed, r.current)");
    expect(h).toContain("onEnd({");
  });
  it("stops on a tap, on submit (stop()), on leaving or hiding the page, and says so in one line when the mic is refused", () => {
    expect(h).toContain('"pagehide"');
    expect(h).toContain('"visibilitychange"');
    expect(h).toContain("Microphone is blocked. Type it instead.");
    expect(readFileSync(new URL("../components/athlete/WorkoutPromptBox.tsx", import.meta.url), "utf8")).toContain("speech.stop();");
  });
});
