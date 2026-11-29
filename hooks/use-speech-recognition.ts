"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SAFETY_SILENCE_MS, joinSpeech, onEnd, transcriptOf } from "@/lib/speech-session";

/** The two names the browser API goes by; just enough of its shape to use it. */
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type Ctor = new () => Recognition;
const ctor = (): Ctor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/**
 * Dictation that stays open until the person taps stop. `toggle()` starts it, or stops it when it is running. The browser ends a
 * recognition on a pause (Safari on iOS does it even with `continuous`), so on its end it is started again at once and what was
 * said before is kept, once (lib/speech-session). It stops only: on a tap, on `stop()` (the box calls it on submit), when the page
 * is left or hidden, after 2 minutes with nothing said, or on an error no restart can fix (the mic is blocked).
 * `onText` gets everything said in this listening session as one string, live (interim words included), on every update.
 * `supported` is false where the browser has no such API (and on the server): the caller shows no mic. `error` is one short
 * line when the mic was refused or listening failed; the text box stays usable.
 */
export function useSpeechRecognition(onText: (transcript: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef<{ rec: Recognition; startedAt: number } | null>(null);
  const run = useRef({ active: false, stopRequested: false, fatal: false, committed: "", current: "", lastSpeechAt: 0, quickEnds: 0, heard: false, silenceTimer: null as ReturnType<typeof setTimeout> | null, restartTimer: null as ReturnType<typeof setTimeout> | null });
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const clearTimers = () => {
    if (run.current.silenceTimer) clearTimeout(run.current.silenceTimer);
    if (run.current.restartTimer) clearTimeout(run.current.restartTimer);
    run.current.silenceTimer = run.current.restartTimer = null;
  };
  const finish = useCallback(() => {
    clearTimers();
    run.current.active = false;
    live.current = null;
    setListening(false);
  }, []);

  /** One recognition. When the browser ends it, onEnd decides: start another at once, or finish. */
  const begin = useCallback(() => {
    const C = ctor();
    const r = run.current;
    if (!C || !r.active) return;
    const rec = new C();
    rec.lang = navigator.language || "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    const startedAt = Date.now();
    r.current = "";
    r.heard = false;
    // The safety stop: nothing said for 2 minutes.
    const arm = () => {
      if (r.silenceTimer) clearTimeout(r.silenceTimer);
      r.silenceTimer = setTimeout(() => {
        r.stopRequested = true;
        live.current?.rec.stop();
        if (!live.current) finish();
      }, SAFETY_SILENCE_MS);
    };
    rec.onstart = () => {
      setListening(true);
      arm();
    };
    rec.onresult = (e) => {
      const said = transcriptOf(e.results);
      r.current = said;
      if (said) {
        r.heard = true;
        r.lastSpeechAt = Date.now();
        arm();
      }
      onTextRef.current(joinSpeech(r.committed, said));
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        r.fatal = true;
        setError("Microphone is blocked. Type it instead.");
      } else if (e.error === "audio-capture") {
        r.fatal = true;
        setError("No microphone found. Type it instead.");
      } else if (e.error === "network") {
        r.fatal = true;
        setError("Couldn't reach speech recognition. Type it instead.");
      }
      // "no-speech" and "aborted" are just the browser ending it: the end handler restarts.
    };
    rec.onend = () => {
      if (live.current?.rec !== rec) return;
      // Keep what this one heard (an unfinished last phrase too), then decide.
      r.committed = joinSpeech(r.committed, r.current);
      r.current = "";
      const d = onEnd({ stopRequested: r.stopRequested, fatal: r.fatal, silentMs: Date.now() - (r.lastSpeechAt || startedAt), livedMs: Date.now() - startedAt, heard: r.heard, quickEnds: r.quickEnds });
      if (d.kind === "finish") {
        if (d.reason === "stuck") setError("Couldn't keep listening. Type it instead.");
        return finish();
      }
      r.quickEnds = d.quickEnds;
      live.current = null;
      const again = () => {
        r.restartTimer = null;
        if (r.active && !r.stopRequested) begin();
      };
      if (d.afterMs > 0) r.restartTimer = setTimeout(again, d.afterMs);
      else again();
    };
    live.current = { rec, startedAt };
    try {
      rec.start();
    } catch {
      setError("Couldn't start the microphone. Type it instead.");
      finish();
    }
  }, [finish]);

  useEffect(() => {
    setSupported(ctor() != null);
    // Leaving the page (or hiding it) stops the microphone.
    const leave = () => {
      run.current.stopRequested = true;
      live.current?.rec.abort();
      finish();
    };
    const hidden = () => document.visibilityState === "hidden" && leave();
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
      leave();
    };
  }, [finish]);

  /** Stop listening (the tap on the mic, the box's submit). What was said stays; no restart follows. */
  const stop = useCallback(() => {
    const r = run.current;
    if (!r.active) return;
    r.stopRequested = true;
    if (r.restartTimer || !live.current) return finish();
    live.current.rec.stop();
  }, [finish]);

  const toggle = useCallback(() => {
    const r = run.current;
    if (r.active) return stop();
    if (!ctor()) return;
    setError(null);
    Object.assign(r, { active: true, stopRequested: false, fatal: false, committed: "", current: "", lastSpeechAt: Date.now(), quickEnds: 0, heard: false });
    begin();
  }, [begin, stop]);

  return { supported, listening, error, toggle, stop };
}
