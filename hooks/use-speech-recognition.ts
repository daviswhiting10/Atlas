"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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

/** How long after the last words the dictation stops by itself (the browser also ends it when it hears silence). */
export const SILENCE_MS = 2500;

/**
 * Dictation with the browser's SpeechRecognition. `toggle()` starts it, or stops it when it is running; it also stops on silence.
 * `onText` gets the transcript so far (words said in this go, as one string) on every update. `supported` is false where the
 * browser has no such API (and on the server): the caller shows no mic. `error` is a short message when the mic was refused.
 */
export function useSpeechRecognition(onText: (transcript: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const silence = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  useEffect(() => {
    setSupported(ctor() != null);
    return () => {
      if (silence.current) clearTimeout(silence.current);
      rec.current?.abort();
    };
  }, []);

  const stop = useCallback(() => rec.current?.stop(), []);

  const toggle = useCallback(() => {
    if (rec.current && listening) return void rec.current.stop();
    const C = ctor();
    if (!C) return;
    setError(null);
    const r = new C();
    r.lang = navigator.language || "en-US";
    r.continuous = false;
    r.interimResults = true;
    const arm = () => {
      if (silence.current) clearTimeout(silence.current);
      silence.current = setTimeout(() => r.stop(), SILENCE_MS);
    };
    r.onstart = () => {
      setListening(true);
      arm();
    };
    r.onresult = (e) => {
      const said = Array.from(e.results).map((x) => x[0]?.transcript ?? "").join(" ").replace(/\s+/g, " ").trim();
      onTextRef.current(said);
      arm();
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setError("Microphone is blocked. Type it instead.");
      else if (e.error && e.error !== "no-speech" && e.error !== "aborted") setError("Couldn't hear that. Type it instead.");
    };
    r.onend = () => {
      if (silence.current) clearTimeout(silence.current);
      setListening(false);
      if (rec.current === r) rec.current = null;
    };
    rec.current = r;
    try {
      r.start();
    } catch {
      rec.current = null;
      setError("Couldn't start the microphone.");
    }
  }, [listening]);

  return { supported, listening, error, toggle, stop };
}
