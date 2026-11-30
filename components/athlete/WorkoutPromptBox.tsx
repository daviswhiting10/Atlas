"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Loader2, Mic, Square } from "lucide-react";
import { SheetLock } from "@/components/ui/sheet-lock";
import { useEscape } from "@/hooks/use-escape";
import { useSpeechRecognition } from "@/hooks/use-speech-recognition";
import { cardioLabel, setsLabel, summaryLine } from "@/lib/workout-prompt/format";
import type { ParseResult, ParsedWorkout } from "@/lib/workout-prompt/types";
import { cn } from "@/lib/utils";

/**
 * ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * "What did you do?": say or type a workout, the AI turns it into one, the person checks it, then it is logged.
 * (For W1: this file is the whole UI. It does no AI call and writes nothing: you pass the parse and the logging in.)
 *
 * EXPORTS
 *   <WorkoutPromptBox parse onStart onEdit? className? />   the prompt box on Today, with its confirmation sheet
 *   <WorkoutConfirmSheet workout busy? onStart onEdit onCancel />   the sheet alone (the box opens it; a preview can too)
 *   <TodayPrompt />   (components/athlete/TodayPrompt.tsx) the box wired for Today: parse = POST /api/sessions/from-prompt,
 *     Start logging = logParsedWorkout(workout, today) from lib/actions/prompt-log, Edit = the QuickLog handoff below.
 *   types (lib/workout-prompt/types): the contract with the route (ParsedWorkout, ParsedExercise, ParsedSet, ParseResult)
 *   handoff (lib/workout-prompt/handoff): saveForEdit(workout) / takeForEdit(): the workout goes to /workouts/new?from=prompt
 *     through sessionStorage, and QuickLog (components/sessions/QuickLog.tsx) opens with it pre-loaded (once).
 *   wording (lib/workout-prompt/format): setsLabel(exercise), cardioLabel(cardio), summaryLine(workout)
 *   hook (hooks/use-speech-recognition): useSpeechRecognition(onText) -> { supported, listening, error, toggle, stop }
 *
 * PROPS  <WorkoutPromptBox>
 *   parse   (text: string) => Promise<ParseResult>          { ok: true, workout } opens the sheet;
 *                                                            { ok: false, error } shows `error` under the box and keeps the text.
 *                                                            A throw shows a generic "Couldn't build that" line.
 *   onStart (workout: ParsedWorkout) => void | Promise<void>   "Start logging". Save the session (workout.prompt holds the
 *                                                            text as sent, to keep with it). While the
 *                                                            promise is pending the button shows a spinner; if it throws the
 *                                                            sheet stays open with an error. When it resolves the sheet closes
 *                                                            and the text is cleared. NOT called when workout.missingReps: then
 *                                                            Start logging does what Edit does (onEdit), under the line
 *                                                            "Add the reps, then Save.", because it can't be saved as it is.
 *   onEdit  (workout: ParsedWorkout) => void  (optional)    "Edit". Open your editor with the workout. Without it, the sheet
 *                                                            closes and the text box is focused so the person can reword it.
 *   className  optional, on the wrapper. Width is the parent's: it is w-full (the Today card width; sm:max-w-sm like Start).
 *
 * PROPS  <WorkoutConfirmSheet>   workout, busy?: boolean, error?: string | null, onStart, onEdit, onCancel (all callbacks no-arg)
 *
 * BEHAVIOUR
 *   - Mic: only where the browser has SpeechRecognition (feature-detected after mount; the box is the same without it).
 *     Tap to start, tap again to stop: it stays open until then, even across the pauses where a browser ends the recognition
 *     (it is restarted at once and nothing said is lost or doubled). It also stops on submit, on leaving the screen, after 2 minutes
 *     of silence, or when the mic is refused (one line says so; the box stays usable). The words appear live in the text box;
 *     they are NOT sent for you (tap the arrow, or Enter, to build). Words already in the box stay; dictation adds to them.
 *   - Loading: the box itself shows a small spinner and "Building your workout..." (no overlay, no full screen).
 *   - Sheet: opens from the bottom (a centered card on desktop), same look as the other session sheets.
 *   - The box makes no AI call on its own; with no parse prop it would do nothing: parse and onStart are required.
 * ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
 */
export function WorkoutPromptBox({
  parse,
  onStart,
  onEdit,
  className,
}: {
  parse: (text: string) => Promise<ParseResult>;
  onStart: (workout: ParsedWorkout) => void | Promise<void>;
  onEdit?: (workout: ParsedWorkout) => void;
  className?: string;
}) {
  const [text, setText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workout, setWorkout] = useState<ParsedWorkout | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // What was in the box when dictation began: what is said is added to it.
  const before = useRef("");
  const speech = useSpeechRecognition((said) => setText([before.current, said].filter(Boolean).join(" ")));

  function mic() {
    if (!speech.listening) before.current = text.trim();
    speech.toggle();
  }

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (!t || parsing) return;
    speech.stop();
    setError(null);
    setParsing(true);
    try {
      const res = await parse(t);
      // The words go along with the workout (to Start logging, or Edit) and are saved with the session; never shown.
      if (res.ok) setWorkout({ ...res.workout, prompt: t });
      else setError(res.error);
    } catch {
      setError("Couldn't build that. Try again, or log it by hand.");
    } finally {
      setParsing(false);
    }
  }

  async function start() {
    if (!workout) return;
    // Some set has no reps: it can't be saved as it is, so Start logging is Edit (with the line telling them why).
    if (workout.missingReps) return edit();
    setStarting(true);
    setStartError(null);
    try {
      await onStart(workout);
      setWorkout(null);
      setText("");
    } catch {
      setStartError("Couldn't start it. Try again.");
    } finally {
      setStarting(false);
    }
  }

  function edit() {
    if (!workout) return;
    const w = workout;
    setWorkout(null);
    if (onEdit) onEdit(w);
    else requestAnimationFrame(() => input.current?.focus());
  }

  const canSend = text.trim().length > 0 && !speech.listening && !parsing;
  const message = error ?? speech.error;
  return (
    <div className={cn("w-full sm:max-w-sm", className)}>
      <form onSubmit={submit} className="flex h-[52px] items-center rounded-2xl border border-line-strong bg-dusk-raised pl-4 pr-1.5 focus-within:border-signal">
        {parsing ? (
          <p role="status" className="flex min-w-0 flex-1 items-center gap-2.5 text-[15px] text-ink-soft">
            <Loader2 aria-hidden className="h-4 w-4 shrink-0 animate-spin text-signal" />
            <span className="truncate">Building your workout...</span>
          </p>
        ) : (
          <label className="min-w-0 flex-1">
            <span className="sr-only">What did you do?</span>
            <input
              ref={input}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={speech.listening ? "Listening…" : "What did you do?"}
              enterKeyHint="send"
              autoComplete="off"
              maxLength={600}
              className="h-full w-full bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-mute"
            />
          </label>
        )}
        {canSend && (
          <button type="submit" aria-label="Build my workout" className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-signal">
            <ArrowUp className="h-5 w-5" strokeWidth={2.4} />
          </button>
        )}
        {speech.supported && (
          <button
            type="button"
            onClick={mic}
            disabled={parsing}
            aria-label={speech.listening ? "Stop dictating" : "Dictate"}
            aria-pressed={speech.listening}
            className={cn("press flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40", speech.listening ? "animate-pulse bg-signal text-bone" : "text-ink-soft hover:text-ink")}
          >
            {speech.listening ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-5 w-5" />}
          </button>
        )}
      </form>
      {message && (
        <p role="alert" className="mt-2 text-[13px] leading-snug text-destructive">
          {message}
        </p>
      )}
      {workout && <WorkoutConfirmSheet workout={workout} busy={starting} error={startError} onStart={start} onEdit={edit} onCancel={() => !starting && setWorkout(null)} />}
    </div>
  );
}

/** The check before anything is logged: the AI's title, the exercises, the length, and what to do with it. */
export function WorkoutConfirmSheet({
  workout,
  busy = false,
  error = null,
  onStart,
  onEdit,
  onCancel,
}: {
  workout: ParsedWorkout;
  busy?: boolean;
  error?: string | null;
  onStart: () => void;
  onEdit: () => void;
  onCancel: () => void;
}) {
  useEscape(true, onCancel);
  // On <body>: inside the page's animated header or sticky bars a fixed sheet would be placed against that, not the screen.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(
    <div className="fade-in fixed inset-0 z-50 flex items-end justify-center bg-night/40 backdrop-blur-sm sm:items-center" onClick={onCancel}>
      <SheetLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={workout.title}
        onClick={(e) => e.stopPropagation()}
        className="sheet-up flex max-h-[88dvh] w-full max-w-md flex-col rounded-t-[28px] bg-bone px-5 pt-5 sm:rounded-[28px]"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)" }}
      >
        <h2 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-ink [overflow-wrap:anywhere]">{workout.title}</h2>
        <p className="tnum mt-1 text-[14px] text-ink-mute">{summaryLine(workout)}</p>
        {workout.exercises.length > 0 && (
        <ul className="mt-3 min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain border-y border-line" aria-label="Exercises">
          {/* Cardio beside the lifts: one row on top, the same session ("Walk · 20 min"). */}
          {workout.cardio && (
            <li className="flex items-baseline justify-between gap-4 py-2.5 text-[15px]">
              <span className="min-w-0 font-semibold text-ink">{workout.cardio.label}</span>
              <span className="tnum shrink-0 text-ink-soft">{cardioLabel({ ...workout.cardio, label: "" })}</span>
            </li>
          )}
          {workout.exercises.map((e, i) => (
            <li key={`${e.name}-${i}`} className="flex items-baseline justify-between gap-4 py-2.5 text-[15px]">
              <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">{e.name}</span>
              <span className="tnum shrink-0 text-ink-soft">{setsLabel(e)}</span>
            </li>
          ))}
        </ul>
        )}
        {workout.missingReps && <p className="mt-3 text-[14px] font-medium text-ink">Add the reps, then Save.</p>}
        {error && (
          <p role="alert" className="mt-3 text-[13px] text-destructive">
            {error}
          </p>
        )}
        <div className="mt-4 flex flex-col gap-2">
          <button type="button" onClick={onStart} disabled={busy} className="press flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-dusk-button text-[17px] font-semibold text-dusk-button-text hover:bg-dusk-button/90 disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Start logging
          </button>
          <button type="button" onClick={onEdit} disabled={busy} className="press flex h-12 w-full items-center justify-center rounded-2xl border border-line-strong text-[16px] font-semibold text-ink disabled:opacity-60">
            Edit
          </button>
          <button type="button" onClick={onCancel} disabled={busy} className="press flex h-11 w-full items-center justify-center text-[15px] font-semibold text-ink-soft disabled:opacity-60">
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
