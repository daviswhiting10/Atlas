"use client";

import { SheetLock } from "@/components/ui/sheet-lock";
import { SupersetOutline } from "@/components/logger/SupersetOutline";
import { COOLDOWN, WARMUP, parts, structure } from "@/lib/workouts/structure";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { ExerciseThumb } from "@/components/ExercisePicture";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { pushOrLoad } from "@/lib/nav-watchdog";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronsUpDown, Loader2, MoreHorizontal, Medal, Minus, Plus, Timer, X } from "lucide-react";
import type { LoggerData, LoggerExercise, LoggerSet } from "@/lib/athlete/data";
import { finishWorkout, planAddExercise, planKeepSuperset, planAddLastTime, planRemoveExercise, planSetTargets, planSwapExercise, saveMySessionNote, saveSet, freshLoggerSets } from "@/lib/actions/athlete";
import { keptMessage, supersetChange } from "@/lib/plan/superset";
import { KeepSupersetSheet } from "@/components/logger/KeepSupersetSheet";
import { AddedLastTime } from "@/components/logger/AddedLastTime";
import { addedToast } from "@/lib/sessions/added";
import { reconcile } from "@/lib/sessions/reconcile";
import { MySessionNote } from "@/components/athlete/MySessionNote";
import { ExercisePicker } from "@/components/exercises/ExercisePicker";
import { PendingExercises, usePendingExercises } from "@/components/exercises/pending";
import { TargetEditor } from "./TargetEditor";
import { isRecord } from "@/lib/plan/overload";
import { FOLD_DELAY_MS, RECORD_RING, STUCK_MS, UnsavedDot } from "@/components/logger/set-marks";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { canMerge, groupOf, mergeWith, sessionOrder, stepOrder, type OrderEntry } from "@/lib/sessions/order";
import { pairRest, restDue } from "@/lib/sessions/superset-rest";
// The coach logger's hold-and-drag (hold a card's header to lift it, drop between cards to reorder,
// hold over a card to superset). Imported as it is; nothing in that folder is changed.
import { useDragOrder } from "@/app/(dashboard)/clients/[id]/log/useDragOrder";
import { DragHandle, DragStatus } from "@/components/logger/DragHandle";
import { cn } from "@/lib/utils";
import { useLongPress } from "@/hooks/use-long-press";
import { allDone, firstUndone, nextOpen } from "@/lib/sessions/flow";
import { bulkIndices, exerciseBulk, missingWeight, queueBulk, workoutBulk, type BulkMode } from "@/lib/sessions/check-all";
import { CheckAllButton, CheckAllSheet } from "@/components/logger/check-all";
import { DurationStepper } from "@/components/athlete/DurationStepper";
import { durationRange, formatClock } from "@/lib/sessions/duration";
import { addPending, clearDrafts, clearPending, clearPendingNote, growTo, isNetworkError, NoAnswer, pendingKey, pendingNotes, readPending, setPendingNote, tickDiffers } from "@/lib/sessions/pending";
import { CardioSetRow, ExerciseNote, LastTimeLine } from "@/components/athlete/CardioFields";
import { defaultDistanceUnit, type DistUnit } from "@/lib/athlete/cardio-fields";
import { noteSetFor } from "@/lib/sessions/cardio-set";
import { minutesBetween } from "@/lib/sessions/started-at";
import { elapsedMs, formatElapsed } from "@/lib/athlete/elapsed";
import { useNow } from "@/hooks/use-now";
import { conflictMessage } from "@/lib/sessions/replay";
import { queuedFinish } from "@/lib/sessions/pending-finish";
import { finishAction, sendFinish } from "@/lib/sessions/finish";
import { FinishSheet } from "@/components/logger/FinishSheet";
import { summaryView } from "@/lib/sessions/summary-copy";
import { loggedVolume } from "@/lib/sessions/volume";

/** Set while the page is going away: a save cut off by a reload or close isn't a failed save. */
let leaving = false;
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => (leaving = true));
  window.addEventListener("beforeunload", () => (leaving = true));
  // Back from the back/forward cache: the page is live again.
  window.addEventListener("pageshow", () => (leaving = false));
}

/** The browser's storage, or null where there is none (private mode, the server). */
const store = () => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};
import { ExerciseName } from "@/components/ExerciseName";

type SetMap = Record<string, LoggerSet[]>;

/** A set's tick is ignored this long after the cards fold, open or move under the finger. */
const SETTLE_MS = 400;
/** A save the server didn't answer (a 5xx) is sent again after this long. */
const RETRY_MS = 4000;
/** Finish waits this long for sets still being sent again, then says which haven't saved. */
const FINISH_WAIT_MS = 10_000;
const FINISH_POLL_MS = 1500;

/** Heaviest load the logger accepts. Above any real lift, low enough to catch a typo like 1450 for 145. */
const MAX_WEIGHT_LB = 1000;

const clock = (totalSeconds: number) => {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// ── Stepper ─────────────────────────────────────────────────────────────────

function Stepper({
  value,
  step,
  unit,
  label,
  onChange,
  dim,
  muted = false,
  settled,
  showButtons,
  onArm,
  bodyweight,
  perHand,
}: {
  value: number | null;
  step: number;
  unit: string;
  label: string;
  onChange: (v: number | null) => void;
  dim: boolean;
  /** A weight carried down from set 1 into a set that had none: shown muted until it's ticked or edited. */
  muted?: boolean;
  /** False just after cards fold, open or move: a +/− tapped now was meant for what was there (it would change a logged set). */
  settled: () => boolean;
  /** − and + show on the active set only (and on a set you tapped into); elsewhere they keep their room but can't be touched. */
  showButtons: boolean;
  /** The number was tapped: this set's − and + show from now on. */
  onArm: () => void;
  /** The unit under the number is the switch: lb, or BW (bodyweight: no weight to enter). */
  bodyweight?: { on: boolean; toggle: () => void };
  /** A dumbbell or kettlebell: beside the unit, ×2 (a bell in each hand, the weight is one) or ×1. */
  perHand?: { on: boolean; toggle: () => void };
}) {
  const bump = (dir: 1 | -1) => {
    if (!settled()) return;
    const next = value == null ? (dir === 1 ? step : 0) : Math.max(0, Math.round((value + dir * step) * 100) / 100);
    onChange(unit === "lb" ? Math.min(next, MAX_WEIGHT_LB) : next);
  };
  return (
    <div className={cn("flex h-[52px] min-w-0 flex-1 items-center rounded-2xl border bg-dusk-raised", dim ? "border-signal/25 bg-signal/[0.04]" : "border-line-strong")}>
      <button type="button" onClick={() => bump(-1)} aria-label={`Decrease ${label}`} className={cn("press relative flex h-full w-9 shrink-0 items-center justify-center text-ink-mute before:absolute before:-inset-x-1 before:inset-y-0 hover:text-ink", !showButtons && "invisible")}>
        <Minus className="h-4 w-4" />
      </button>
      <label className="flex min-w-0 flex-1 flex-col items-center justify-center self-stretch">
        <input
          type="number"
          inputMode="decimal"
          min={0}
          max={unit === "lb" ? MAX_WEIGHT_LB : undefined}
          step={step}
          value={bodyweight?.on ? "" : (value ?? "")}
          placeholder={bodyweight?.on ? "BW" : "–"}
          aria-label={label}
          onChange={(e) => onChange(e.target.value === "" ? null : Math.min(Math.max(0, Number(e.target.value)), unit === "lb" ? MAX_WEIGHT_LB : 999))}
          onFocus={(e) => {
            onArm();
            e.target.select();
          }}
          className={cn("tnum w-full bg-transparent text-center text-[17px] leading-none outline-none [appearance:textfield] placeholder:text-ink-mute [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none", muted ? "font-normal text-ink-mute" : "font-semibold text-ink")}
        />
        {bodyweight ? (
          <span className="flex items-center">
            <button type="button" onClick={bodyweight.toggle} aria-pressed={bodyweight.on} aria-label={bodyweight.on ? `${label}: bodyweight (tap to use a weight)` : `${label}: lb (tap for bodyweight)`} className={cn("press relative -mb-1 mt-0.5 rounded-md px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide before:absolute before:-inset-x-2 before:-inset-y-2", bodyweight.on ? "bg-signal/20 text-signal" : "text-ink-mute")}>
              {bodyweight.on ? "BW" : unit}
            </button>
            {perHand && !bodyweight.on && (
              <button type="button" onClick={perHand.toggle} aria-pressed={perHand.on} aria-label={perHand.on ? `${label}: per hand, two bells (tap for one)` : `${label}: one bell (tap for per hand)`} className={cn("press relative -mb-1 mt-0.5 rounded-md px-2 py-1 text-[10px] font-semibold tracking-wide before:absolute before:-inset-x-1 before:-inset-y-2", perHand.on ? "bg-signal/20 text-signal" : "text-ink-mute")}>
                {perHand.on ? "×2" : "×1"}
              </button>
            )}
          </span>
        ) : (
          <span className="mt-0.5 text-[10px] font-medium uppercase tracking-wide text-ink-mute">{unit}</span>
        )}
      </label>
      <button type="button" onClick={() => bump(1)} aria-label={`Increase ${label}`} className={cn("press relative flex h-full w-9 shrink-0 items-center justify-center text-ink-mute before:absolute before:-inset-x-1 before:inset-y-0 hover:text-ink", !showButtons && "invisible")}>
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

// ── Logger ──────────────────────────────────────────────────────────────────

/** The saves the logger makes. Real ones by default; the demo (lib/demo/actions) passes stand-ins that keep everything in memory. */
export type LoggerActions = {
  saveSet: typeof saveSet;
  finishWorkout: typeof finishWorkout;
  planAddExercise: typeof planAddExercise;
  planRemoveExercise: typeof planRemoveExercise;
  planSetTargets: typeof planSetTargets;
  planSwapExercise: typeof planSwapExercise;
  /** The athlete's own note on the session (Session complete). Optional so older stand-ins still fit. */
  saveNote?: typeof saveMySessionNote;
  /** Read this session's sets again when the logger opens (the demo has none). */
  freshSets?: typeof freshLoggerSets;
  /** Keep a superset made here in the plan, from now on (not in the demo). */
  planKeepSuperset?: typeof planKeepSuperset;
  /** The "Last time you added …" card's two actions (the demo has no card). */
  addLastTime?: typeof planAddLastTime;
};
const REAL_ACTIONS: LoggerActions = { saveSet, finishWorkout, planAddExercise, planRemoveExercise, planSetTargets, planSwapExercise, saveNote: saveMySessionNote, freshSets: freshLoggerSets, planKeepSuperset, addLastTime: planAddLastTime };

export function WorkoutLogger({ data, actions = REAL_ACTIONS, base = "" }: { data: LoggerData; /** The saves; the demo passes in-memory stand-ins. */ actions?: LoggerActions; /** Prefix for links ("/demo"). */ base?: string }) {
  const router = useRouter();
  const [sets, setSetsState] = useState<SetMap>(() => Object.fromEntries(data.exercises.map((e) => [e.aweId, e.sets])));
  const setsRef = useRef(sets);
  // Cards that are open: the first exercise with sets left to log (once the page has settled, the one holding the first set
  // not done in this session's order: see "Where it opens" below). Tap a header to fold or open.
  const [open, setOpen] = useState<Set<string>>(() => {
    const first = data.exercises.find((e) => e.sets.some((s) => !s.done)) ?? data.exercises[0];
    return new Set(first ? [first.aweId] : []);
  });
  // When a card folds, opens or moves, the cards under the finger change: a tick right after is a
  // second tap meant for what was there (a double tap on a header, a tap just after a drop), not a
  // set logged. It's ignored until the screen has settled. (The click after a lift is swallowed
  // wherever it lands by useDragOrder.)
  const movedAt = useRef(0);
  const firstLayout = useRef(true);
  const settled = () => performance.now() - movedAt.current > SETTLE_MS;
  const setOpenFor = (aweId: string, on: boolean) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (on) next.add(aweId);
      else next.delete(aweId);
      return next;
    });
  const [rest, setRest] = useState<{ endsAt: number; total: number } | null>(null);
  // One clock for the running time and the rest countdown: the time now, not a count of ticks (lib/athlete/elapsed), read
  // again every second and the moment the app comes back to the front.
  const now = useNow(true);
  const [records, setRecords] = useState<Record<string, string>>({});
  /** Sets whose save failed, or has waited offline a while: one small amber dot on that row. Never shown for a save that worked. */
  const [unsaved, setUnsaved] = useState<Record<string, true>>({});
  // The set whose number was last tapped into: it gets − and + like the active set (the first one not done) does.
  const [armed, setArmed] = useState<string | null>(null);
  const stuckTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const markUnsaved = useCallback((key: string, on: boolean) => setUnsaved((u) => (on === (key in u) ? u : on ? { ...u, [key]: true } : Object.fromEntries(Object.entries(u).filter(([k]) => k !== key)))), []);
  const clearStuck = useCallback(
    (key: string) => {
      clearTimeout(stuckTimers.current.get(key));
      stuckTimers.current.delete(key);
      markUnsaved(key, false);
    },
    [markUnsaved]
  );
  const [switching, setSwitching] = useState(false);
  const [summary, setSummary] = useState<null | { minutes: number }>(null);
  const [finishing, startFinish] = useTransition();
  // When the session started: its stored start (lib/sessions/started-at), from the server. None before the first set is
  // saved (no clock shows then); the first save brings it. The running time and the saved length both come from it.
  const [startedAt, setStartedAt] = useState<string | null>(data.startedAt ?? null);
  const startedAtRef = useRef(startedAt);
  startedAtRef.current = startedAt;
  // The athlete did something (a tap, a scroll): the logger stops placing the screen for them.
  const acted = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const debounce = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // ── This session's order (hold a card's header and drag it) ─────────────────────
  // Kept on this phone for the session, and sets follow their exercise. A superset made here (or one the plan has, split) can
  // also be kept in the plan for this workout from now on: asked once, right after the move.
  const orderKey = `atlas:order:${data.id}`;
  const [savedOrder, setSavedOrderState] = useState<OrderEntry[] | null>(null);
  const [keepAsk, setKeepAsk] = useState<null | { kind: "group"; aweIds: string[] } | { kind: "split"; aweId: string }>(null);
  /** Only someone who makes their own plan (a coach's client keeps the plan as the coach wrote it). */
  const canKeep = !!actions.planKeepSuperset && !data.coachPlan && data.status !== "LOGGED";
  const setSavedOrder = (o: OrderEntry[] | null) => {
    if (o && canKeep) {
      const asked = supersetChange(order, o, sessionOrder(data.exercises.map((e) => ({ aweId: e.aweId, section: e.role })), null));
      if (asked) setKeepAsk(asked);
    }
    setSavedOrderState(o);
    try {
      if (o) store()?.setItem(orderKey, JSON.stringify(o));
    } catch {}
  };
  const keepSuperset = (k: NonNullable<typeof keepAsk>) => {
    setKeepAsk(null);
    const keep = actions.planKeepSuperset;
    if (!keep) return;
    startBusy(async () => {
      await queue.current; // sets already tapped are saved first
      const res = await keep(k.kind === "group" ? { workoutId: data.id, aweIds: k.aweIds } : { workoutId: data.id, split: k.aweId });
      if (!res.ok) return void toast.error(res.error);
      toast.success(keptMessage(res.updated, res.skipped));
      router.refresh();
    });
  };
  useEffect(() => {
    try {
      const raw = store()?.getItem(orderKey);
      if (raw) setSavedOrderState(JSON.parse(raw));
    } catch {}
  }, [orderKey]);
  const order = useMemo(() => sessionOrder(data.exercises.map((e) => ({ aweId: e.aweId, section: e.role })), savedOrder), [data.exercises, savedOrder]);
  /** The exercises in this session's order, each in the part it was moved to. */
  const exercises = useMemo(() => {
    const byId = new Map(data.exercises.map((e) => [e.aweId, e]));
    return order.flatMap((o) => {
      const ex = byId.get(o.aweId);
      return ex ? [{ ...ex, role: o.section }] : [];
    });
  }, [data.exercises, order]);
  useLayoutEffect(() => {
    if (firstLayout.current) firstLayout.current = false;
    else movedAt.current = performance.now();
  }, [open, order]);
  const drag = useDragOrder({ order, enabled: data.status !== "LOGGED", onChange: setSavedOrder });
  /** Up, Down and "superset with the one above", for screen readers (the drag gestures, as buttons). */
  const moves = (aweId: string) => {
    const i = order.findIndex((o) => o.aweId === aweId);
    const above = order[i - 1]?.aweId;
    return {
      up: () => setSavedOrder(stepOrder(order, aweId, -1)),
      down: () => setSavedOrder(stepOrder(order, aweId, 1)),
      merge: above && canMerge(order, aweId, above) && order[i - 1].section !== order[i].section ? () => setSavedOrder(mergeWith(order, aweId, above)) : undefined,
    };
  };

  const apply = useCallback((next: SetMap) => {
    setsRef.current = next;
    setSetsState(next);
  }, []);

  // The page this opened from can be an old copy (the app keeps and prefetches pages), so a tick saved last time may not be in
  // it. Opening the logger reads this session's sets again: what hasn't been touched since opening takes the fresh sets.
  const openedSets = useRef(sets);
  const freshSets = actions.freshSets;
  useEffect(() => {
    if (!freshSets) return;
    let live = true;
    freshSets({ assignedWorkoutId: data.id })
      .then((r) => {
        if (!live || !r) return;
        const mine = (list: LoggerSet[]) => JSON.stringify(list.map((x) => [x.setNumber, x.weight, x.reps, x.done, x.setLogId, x.distanceM ?? null, x.level ?? null]));
        apply(reconcile(setsRef.current, openedSets.current, r.sets, (a, b) => mine(a) === mine(b)));
        land();
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // Once, when the logger opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.id]);

  /** Sets for an exercise: what's been edited here, or the server's list for one that just arrived. */
  const listOf = (e: LoggerExercise) => sets[e.aweId] ?? e.sets;

  // ── Changing the workout mid-session ──────────────────────────────────────
  // Swaps, new targets and added exercises are saved to the plan, then the
  // page re-reads it. This merges the new plan in without losing a single set
  // already logged here.
  const signature = (e: LoggerExercise) => [e.exerciseId, e.sets.length, e.repMin, e.repMax, e.target.weight, e.target.reps].join("|");
  const signatures = useRef<Record<string, string>>(Object.fromEntries(data.exercises.map((e) => [e.aweId, signature(e)])));
  const jumpTo = useRef<string | null>(null);
  const swapped = useRef(new Set<string>());
  const [busy, startBusy] = useTransition();
  /** The picker: adding an exercise, or swapping this one. */
  const [picker, setPicker] = useState<null | { mode: "add" } | { mode: "swap"; aweId: string }>(null);
  const [editingTarget, setEditingTarget] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  useEffect(() => {
    const prev = setsRef.current;
    const next: SetMap = {};
    for (const e of data.exercises) {
      const local = prev[e.aweId];
      const sig = signature(e);
      const changed = signatures.current[e.aweId] !== sig;
      signatures.current[e.aweId] = sig;
      if (!local) next[e.aweId] = e.sets;
      else if (!changed) next[e.aweId] = local;
      else if (swapped.current.has(e.aweId)) {
        // A swapped exercise starts clean. Sets logged before the swap stay with
        // the exercise they were actually done on, in its history and charts.
        swapped.current.delete(e.aweId);
        next[e.aweId] = e.sets;
      } else {
        // Same exercise, new target: keep every set already saved, re-target the rest.
        const merged = e.sets.map((server) => {
          const mine = local.find((x) => x.setNumber === server.setNumber);
          return mine && (mine.done || mine.setLogId) ? mine : server;
        });
        const extra = local.filter((x) => x.setNumber > e.sets.length && (x.done || x.setLogId));
        next[e.aweId] = [...merged, ...extra];
      }
    }
    apply(next);
    if (jumpTo.current) {
      // A new exercise opens; one that's gone from the plan drops out of the open cards.
      const id = jumpTo.current;
      jumpTo.current = null;
      setOpen((cur) => new Set([...Array.from(cur).filter((x) => data.exercises.some((e) => e.aweId === x)), id]));
    } else {
      setOpen((cur) => new Set(Array.from(cur).filter((x) => data.exercises.some((e) => e.aweId === x))));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.exercises, apply]);

  /** Save a change to the plan, say why if it was refused, and re-read the workout. */
  function change(run: () => Promise<{ ok: true } | { ok: false; error: string }>, done?: string) {
    startBusy(async () => {
      await queue.current; // sets already tapped are saved first
      const res = await run();
      if (!res.ok) return void toast.error(res.error);
      if (done) toast.success(done);
      router.refresh();
    });
  }

  // An exercise typed with no connection is put in (or swapped in) when it's back.
  const offline = usePendingExercises(data.id, async (op, exercise) => {
    if (data.exercises.some((e) => e.exerciseId === exercise.id)) return true; // already in: an earlier send got through
    await queue.current;
    const res = op.target.mode === "swap" ? await actions.planSwapExercise({ aweId: op.target.aweId, workoutId: data.id, exerciseId: exercise.id }) : await actions.planAddExercise({ workoutId: data.id, exerciseId: exercise.id, session: true });
    if (!res.ok) {
      toast.error(res.error);
      return false;
    }
    if ("aweId" in res && typeof res.aweId === "string") jumpTo.current = res.aweId;
    toast.success(op.target.mode === "swap" ? `Swapped for ${exercise.name}` : `${exercise.name} added`);
    router.refresh();
    return true;
  });

  // Escape closes the workout switcher.
  useEffect(() => {
    if (!switching) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSwitching(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [switching]);

  // A rest running when the page went away (iOS reloads it, or the app was closed) carries on: its end is kept on the phone.
  const restKey = `atlas:rest:${data.id}`;
  const restRead = useRef(false);
  useEffect(() => {
    if (!restRead.current) {
      restRead.current = true;
      try {
        const kept = JSON.parse(store()?.getItem(restKey) ?? "null") as { endsAt?: unknown; total?: unknown } | null;
        if (kept && typeof kept.endsAt === "number" && typeof kept.total === "number" && kept.endsAt > Date.now()) setRest({ endsAt: kept.endsAt, total: kept.total });
        else store()?.removeItem(restKey);
      } catch {}
      return;
    }
    try {
      if (rest) store()?.setItem(restKey, JSON.stringify(rest));
      else store()?.removeItem(restKey);
    } catch {}
  }, [rest, restKey]);

  useEffect(() => {
    if (rest && now >= rest.endsAt) {
      setRest(null);
      if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.([120, 60, 120]);
    }
  }, [now, rest]);

  // Saves run one at a time, in order, so the first set of a workout always
  // creates the log before the second one looks for it.
  // Ticks show at once (toggle changes setsRef first); saves run one at a time behind the screen.
  // What the server has for each set, and how many saves for it are still to run: a failed save
  // only rolls the set back to the server's state when no newer one is coming (that one sends the
  // latest state anyway).
  const serverDone = useRef(new Map<string, boolean>());
  // No connection: said in the header, not in a toast (a toast sits over the title and the ⋯).
  const [noSignal, setNoSignal] = useState(false);
  /** The phone is online but the server hasn't answered a save: sets are being sent again. */
  const [retrying, setRetrying] = useState(false);
  const [finishQueued, setFinishQueued] = useState(() => false);
  const pending = useRef(new Map<string, number>());
  // Sets whose save is being sent again after a dropped connection (or a reload): they say what the server had, so a
  // change made meanwhile on another device isn't overwritten (lib/sessions/replay).
  const replay = useRef(new Set<string>());
  // ── The athlete's note on each exercise (one per exercise per session) ──────
  // Typed notes are kept on the phone (the pending queue) from the first keystroke, and go to the server with a save of one of
  // the exercise's sets: the first one ticked, or the lowest-numbered one already saved. A note never saves on its own, so
  // typing one never starts a session.
  const exercisesRef = useRef(data.exercises);
  exercisesRef.current = data.exercises;
  const [notes, setNotes] = useState<Record<string, string>>(() => Object.fromEntries(data.exercises.map((e) => [e.aweId, e.myNote ?? ""])));
  const notesRef = useRef(notes);
  /** What the server has for each exercise's note. */
  const noteSent = useRef<Record<string, string>>(Object.fromEntries(data.exercises.map((e) => [e.aweId, e.myNote ?? ""])));
  const sentNote = (aweId: string) => noteSent.current[aweId] ?? exercisesRef.current.find((e) => e.aweId === aweId)?.myNote ?? "";
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (retryTimer.current && clearTimeout(retryTimer.current)), []);
  const persist = useCallback(
    (aweId: string, setNumber: number) => {
      const key = `${aweId}:${setNumber}`;
      pending.current.set(key, (pending.current.get(key) ?? 0) + 1);
      queue.current = queue.current.then(async () => {
        const left = (pending.current.get(key) ?? 1) - 1;
        pending.current.set(key, left);
        const s = setsRef.current[aweId]?.find((x) => x.setNumber === setNumber);
        if (!s || (!s.done && !s.setLogId)) return;
        const cardio = exercisesRef.current.find((e) => e.aweId === aweId)?.cardio;
        // The exercise's note rides along when the server doesn't have it yet.
        const typed = notesRef.current[aweId];
        const note = typed !== undefined && typed.trim() !== sentNote(aweId).trim() ? typed : undefined;
        try {
          const res = await actions.saveSet({
            assignedWorkoutId: data.id,
            aweId,
            setNumber,
            weight: cardio ? null : s.weight,
            reps: s.reps,
            done: s.done,
            implements: s.implements,
            setLogId: s.setLogId,
            expectDone: replay.current.has(key) ? (serverDone.current.get(key) ?? false) : undefined,
            ...(cardio && { distanceM: s.distanceM ?? null, level: s.level ?? null }),
            ...(note !== undefined && { note }),
          });
          // A 5xx or a timeout comes back as nothing at all: temporary, the tick stays and is sent again.
          if (!res) throw new NoAnswer();
          // An answer without the saved set is a refusal.
          if (!res.setLogId) throw new Error("The set wasn't saved");
          replay.current.delete(key);
          // The session's stored start (the first save creates it): the clock runs from here.
          if (res.startedAt && res.startedAt !== startedAtRef.current) setStartedAt(res.startedAt);
          // Changed on another device while this phone was offline: theirs stands, and this screen shows it.
          if (res.conflict) {
            const c = res.conflict;
            serverDone.current.set(key, c.done);
            clearStuck(key);
            clearPending(store(), data.id, key);
            apply({
              ...setsRef.current,
              [aweId]: (setsRef.current[aweId] ?? []).map((x) => (x.setNumber === setNumber ? { ...x, done: c.done, weight: c.weight ?? x.weight, reps: c.reps ?? x.reps, setLogId: res.setLogId } : x)),
            });
            toast(conflictMessage(setNumber));
            return;
          }
          serverDone.current.set(key, s.done);
          clearStuck(key);
          // Other sets saving don't clear it: a failed one is still waiting for its retry.
          if (!retryTimer.current) setRetrying(false);
          if (note !== undefined) {
            noteSent.current[aweId] = note;
            if (!leaving) clearPendingNote(store(), data.id, aweId, note);
          }
          // Confirmed while the page is closing: the next page may have read the server before this
          // landed, so it stays pending there (that page clears it, or resends it harmlessly).
          if (!leaving) clearPending(store(), data.id, key, s.done);
          apply({
            ...setsRef.current,
            [aweId]: (setsRef.current[aweId] ?? []).map((x) => (x.setNumber === setNumber ? { ...x, setLogId: res.setLogId } : x)),
          });
        } catch (e) {
          // Cut off by a reload or close: it stays pending and is sent again when the page opens.
          if (leaving) return;
          // No connection: the tick stays and is sent when the connection is back. Only a refusal
          // from the server puts the set back.
          if (isNetworkError(e)) {
            replay.current.add(key);
            // Online: the server didn't answer, so say it is retrying. Offline: the real offline wording.
            if (navigator.onLine) setRetrying(true);
            else setNoSignal(true);
            if (!stuckTimers.current.has(key)) stuckTimers.current.set(key, setTimeout(() => markUnsaved(key, true), STUCK_MS));
            // The connection may be fine (a 5xx): no "online" event will come, so try again in a few seconds.
            if (navigator.onLine && !retryTimer.current) {
              retryTimer.current = setTimeout(() => {
                retryTimer.current = null;
                onOnline.current();
              }, RETRY_MS);
            }
            return;
          }
          if (left > 0) return;
          clearPending(store(), data.id, key);
          // Back to the way the server has it: unticked if it never got there, ticked if an un-tick didn't.
          const back = serverDone.current.get(key) ?? false;
          apply({
            ...setsRef.current,
            [aweId]: (setsRef.current[aweId] ?? []).map((x) => (x.setNumber === setNumber ? { ...x, done: back } : x)),
          });
          if (!back) {
            setRecords((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== key)));
          }
          markUnsaved(key, true);
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [apply, data.id, clearStuck, markUnsaved, actions]
  );

  function changeNote(ex: LoggerExercise, text: string) {
    notesRef.current = { ...notesRef.current, [ex.aweId]: text };
    setNotes(notesRef.current);
    // Kept on the phone from the first keystroke (a reload keeps it); forgotten again when it is back to what the server has.
    setPendingNote(store(), data.id, ex.aweId, text);
    if (text.trim() === sentNote(ex.aweId).trim()) clearPendingNote(store(), data.id, ex.aweId, text);
  }
  /** The note field lost focus: it goes now with the exercise's lowest saved set, or waits for its first tick. */
  function commitNote(ex: LoggerExercise) {
    const text = notesRef.current[ex.aweId];
    if (text === undefined || text.trim() === sentNote(ex.aweId).trim()) return;
    const n = noteSetFor(setsRef.current[ex.aweId] ?? ex.sets);
    if (n != null) persist(ex.aweId, n);
  }
  // The distance unit on each cardio exercise: metres on a rower or ski erg, else miles, switched per screen (not saved).
  const [units, setUnits] = useState<Record<string, DistUnit>>({});
  const unitFor = (ex: LoggerExercise): DistUnit => units[ex.aweId] ?? defaultDistanceUnit(ex.name);

  const deloadWeek = data.deloadWeek;

  // Weights carried down from set 1 into sets that had none (muted until ticked or edited). Still editable; logged only when ticked.
  const [filled, setFilled] = useState<Set<string>>(() => new Set());
  function edit(ex: LoggerExercise, i: number, patch: Partial<Pick<LoggerSet, "weight" | "reps" | "implements" | "distanceM" | "level">>) {
    const list = setsRef.current[ex.aweId] ?? ex.sets;
    const before = list[i];
    if (patch.weight !== undefined) {
      const mark = new Set(filled);
      mark.delete(`${ex.aweId}:${before.setNumber}`);
      list.forEach((x, j) => {
        if (j > i && !x.done && x.weight === before.weight && before.weight == null && patch.weight != null) mark.add(`${ex.aweId}:${x.setNumber}`);
      });
      setFilled(mark);
    }
    const next = list.map((s, j) => {
      if (j === i) return { ...s, ...patch };
      // Carry a weight change forward to the sets you haven't done yet.
      if (j > i && !s.done && patch.weight !== undefined && s.weight === before.weight) return { ...s, weight: patch.weight };
      // The same for reps: type them once and the sets still to do follow.
      if (j > i && !s.done && patch.reps !== undefined && s.reps === before.reps) return { ...s, reps: patch.reps };
      // And per hand.
      if (j > i && !s.done && patch.implements !== undefined && s.implements === before.implements) return { ...s, implements: patch.implements };
      return s;
    });
    apply({ ...setsRef.current, [ex.aweId]: next });
    // A cardio set typed into before its tick (time, distance, level): kept on the phone as a draft, so a reload keeps it.
    // Never sent on its own; the tick replaces it.
    if (ex.cardio && !before.done && !before.setLogId) {
      const after = next[i];
      addPending(store(), data.id, `${ex.aweId}:${before.setNumber}`, { done: false, draft: true, reps: after.reps, distanceM: after.distanceM ?? null, level: after.level ?? null });
    }
    if (before.done) {
      const key = `${ex.aweId}:${before.setNumber}`;
      // A ticked set's new values are kept on the phone until saved, so a reload in the meantime keeps them.
      const after = next[i];
      addPending(store(), data.id, key, { done: true, weight: after.weight, reps: after.reps, implements: after.implements, ...(ex.cardio && { distanceM: after.distanceM ?? null, level: after.level ?? null }) });
      clearTimeout(debounce.current[key]);
      debounce.current[key] = setTimeout(() => persist(ex.aweId, before.setNumber), 500);
    }
  }

  /**
   * Personal record? Same rule as the charts (isRecord): the heaviest weight yet on a loaded lift, or the
   * next 5-rep step on bodyweight work, judged against all history and anything else already done today.
   * Returns the label to show, or null.
   */
  function recordFor(ex: LoggerExercise, list: LoggerSet[], i: number): string | null {
    const s = list[i];
    const earlier = list.filter((x, j) => j !== i && x.done);
    const best = {
      weight: Math.max(0, ...ex.history.map((p) => p.weight ?? 0), ...earlier.map((x) => x.weight ?? 0)),
      reps: Math.max(0, ...ex.history.map((p) => p.reps), ...earlier.map((x) => x.reps ?? 0)),
    };
    const mine = { weight: ex.loaded ? s.weight : null, reps: s.reps ?? 0 };
    if (ex.history.length === 0 || deloadWeek || !isRecord(mine, best)) return null;
    return mine.weight != null ? `${mine.weight} lb` : ex.unit === "secs" ? formatClock(mine.reps) : `${mine.reps} reps`;
  }

  const blankWeight = (ex: LoggerExercise, i: number) => (setsRef.current[ex.aweId] ?? ex.sets)[i]?.weight == null;
  /** Ticking in bulk: a weighted lift's set with no weight is held back and asked about in one line; the rest go through applyBulk. False when any was held. */
  function checkBulk(all: Array<{ ex: LoggerExercise; idx: number[] }>): boolean {
    const out = missingWeight(all, blankWeight);
    if (out.message) askWeight(out.message, out.held);
    if (out.groups.length) applyBulk(out.groups, "check");
    return !out.message;
  }
  /** "Enter a weight for Bench Press sets 1–3 first", with one tap to log them as bodyweight (BW is weight 0, as the switch sets it) and tick them. */
  function askWeight(message: string, held: Array<{ ex: LoggerExercise; idx: number[] }>) {
    toast(message, {
      action: {
        label: "Log as bodyweight",
        onClick: () => {
          // Only what is still open and still blank: a weight typed or a tick made since the ask wins.
          const groups = held.map(({ ex, idx }) => ({ ex, idx: idx.filter((i) => blankWeight(ex, i) && !(setsRef.current[ex.aweId] ?? ex.sets)[i]?.done) })).filter((g) => g.idx.length > 0);
          if (groups.length === 0) return;
          const next = { ...setsRef.current };
          for (const { ex, idx } of groups) next[ex.aweId] = (setsRef.current[ex.aweId] ?? ex.sets).map((x, j) => (idx.includes(j) ? { ...x, weight: 0 } : x));
          apply(next);
          applyBulk(groups, "check");
        },
      },
    });
  }

  /**
   * Check all / Uncheck all, for one exercise or the whole workout: each set goes through what a single tick does
   * (on screen at once, kept on the phone until saved, saved in set order, a record judged per set), then the rest
   * timer starts once (or the workout finishes, if that was the last set). Nothing flashes and no toast.
   */
  function applyBulk(groups: Array<{ ex: LoggerExercise; idx: number[] }>, mode: BulkMode) {
    const done = mode === "check";
    const nextSets = { ...setsRef.current };
    const recs: Record<string, string> = {};
    const gone: string[] = [];
    const order: Array<{ aweId: string; setNumber: number; weight: number | null; reps: number | null; implements: number | null; distanceM?: number | null; level?: number | null }> = [];
    for (const { ex, idx } of groups) {
      const running = (setsRef.current[ex.aweId] ?? ex.sets).map((x) => ({ ...x }));
      for (const i of idx) {
        const s = running[i];
        const key = `${ex.aweId}:${s.setNumber}`;
        clearStuck(key);
        if (!serverDone.current.has(key)) serverDone.current.set(key, s.setLogId ? s.done : false);
        if (done) {
          const label = recordFor(ex, running, i);
          if (label) recs[key] = label;
        } else gone.push(key);
        running[i] = { ...s, done };
        order.push({ aweId: ex.aweId, setNumber: s.setNumber, weight: s.weight, reps: s.reps, implements: s.implements, ...(ex.cardio && { distanceM: s.distanceM ?? null, level: s.level ?? null }) });
      }
      nextSets[ex.aweId] = running;
    }
    if (order.length === 0) return;
    apply(nextSets);
    queueBulk(store(), data.id, order.map((o) => ({ ...o, done })));
    for (const o of order) persist(o.aweId, o.setNumber);
    if (!done) {
      setRecords((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !gone.includes(k))));
      return;
    }
    if (Object.keys(recs).length) setRecords((r) => ({ ...r, ...recs }));
    const last = groups[groups.length - 1];
    const lastSet = (nextSets[last.ex.aweId] ?? [])[last.idx[last.idx.length - 1]];
    afterChange(last.ex, lastSet?.plan?.rest ?? undefined);
  }

  function bulkOne(ex: LoggerExercise, mode: BulkMode) {
    if (!settled()) return;
    const list = setsRef.current[ex.aweId] ?? ex.sets;
    const idx = bulkIndices(list.map((x) => x.done), mode, list.map((x) => (x.reps ?? 0) > 0));
    if (idx.length === 0) return void (mode === "check" && toast(`Enter your ${ex.unit === "secs" || ex.cardio ? "time" : "reps"} first`));
    if (mode === "check") checkBulk([{ ex, idx }]);
    else applyBulk([{ ex, idx }], mode);
  }

  /** The whole workout, in the order on screen. */
  function bulkAll(mode: BulkMode) {
    if (!settled()) return;
    const groups = exercises
      .map((ex) => {
        const list = setsRef.current[ex.aweId] ?? ex.sets;
        return { ex, idx: bulkIndices(list.map((x) => x.done), mode, list.map((x) => (x.reps ?? 0) > 0)) };
      })
      .filter((g) => g.idx.length > 0);
    if (groups.length && mode === "check") checkBulk(groups);
    else if (groups.length) applyBulk(groups, mode);
  }
  const [confirmAll, setConfirmAll] = useState<{ mode: BulkMode; count: number } | null>(null);

  function toggle(ex: LoggerExercise, i: number) {
    if (!settled()) return;
    const list = setsRef.current[ex.aweId] ?? ex.sets;
    const s = list[i];
    const done = !s.done;
    if (filled.has(`${ex.aweId}:${s.setNumber}`)) setFilled((f) => new Set(Array.from(f).filter((k) => k !== `${ex.aweId}:${s.setNumber}`)));
    if (done && (s.reps == null || s.reps <= 0)) {
      toast(`Enter your ${ex.unit === "secs" || ex.cardio ? "time" : "reps"} first`);
      return;
    }
    // A weighted lift needs a weight (or BW) before it's ticked: a blank would be next session's target too.
    const noWeight = done ? missingWeight([{ ex, idx: [i] }], () => s.weight == null) : null;
    if (noWeight?.message) return void askWeight(noWeight.message, noWeight.held);
    // The server's state before the screen first changes it (for a rollback if a save fails).
    const key0 = `${ex.aweId}:${s.setNumber}`;
    clearStuck(key0);
    if (!serverDone.current.has(key0)) serverDone.current.set(key0, s.setLogId ? s.done : false);
    const next = list.map((x, j) => (j === i ? { ...x, done } : x));
    apply({ ...setsRef.current, [ex.aweId]: next });
    // Kept on the phone until the server confirms it: a reload mid-save puts it back and resends it.
    addPending(store(), data.id, pendingKey(ex.aweId, s.setNumber), { done, weight: s.weight, reps: s.reps, implements: s.implements, ...(ex.cardio && { distanceM: s.distanceM ?? null, level: s.level ?? null }) });
    persist(ex.aweId, s.setNumber);

    const key = `${ex.aweId}:${s.setNumber}`;
    if (!done) {
      // A set un-ticked: the workout isn't over after all.
      setRecords((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== key)));
      return;
    }

    const label = recordFor(ex, list, i);
    if (label) setRecords((r) => ({ ...r, [key]: label }));

    afterChange(ex, s.plan?.rest ?? undefined, s.setNumber);
  }

  /**
   * After a set is logged or deleted: the workout's last set finishes it (a few seconds later,
   * with an Undo); an exercise's last set moves on to the next exercise with sets left.
   */
  function afterChange(ex: LoggerExercise, restSeconds = ex.restSeconds, setNumber?: number) {
    const lists = data.exercises.map((e) => (setsRef.current[e.aweId] ?? e.sets).map((x) => x.done));
    if (allDone(lists)) {
      setRest(null);
      return;
    }
    // A superset pair (3A / 3B) has one rest, started only when both are logged for that set; anything else rests after each set.
    const group = groupOf(order, ex.aweId);
    const logged = (id: string) => new Set((setsRef.current[id] ?? data.exercises.find((e) => e.aweId === id)?.sets ?? []).filter((x) => x.done).map((x) => x.setNumber));
    const numbers = (id: string) => new Set((setsRef.current[id] ?? data.exercises.find((e) => e.aweId === id)?.sets ?? []).map((x) => x.setNumber));
    if (setNumber != null && !restDue(group, ex.aweId, setNumber, logged, numbers)) setRest(null);
    else {
      restFor.current = ex.aweId;
      const total = group.length > 1 ? pairRest(group.map((id) => (id === ex.aweId ? restSeconds : (data.exercises.find((e) => e.aweId === id)?.restSeconds ?? 0)))) : restSeconds;
      setRest({ endsAt: Date.now() + total * 1000, total });
    }
    // An exercise's last set folds it and opens the next one with sets left (in the order on screen).
    const shown = exercises.map((e) => (setsRef.current[e.aweId] ?? e.sets).length > 0 && (setsRef.current[e.aweId] ?? e.sets).every((x) => x.done));
    const at = exercises.findIndex((e) => e.aweId === ex.aweId);
    if (at === -1 || !shown[at]) return;
    const n = nextOpen(shown, at);
    setTimeout(() => {
      setOpenFor(ex.aweId, false);
      if (n != null) setOpenFor(exercises[n].aweId, true);
    }, FOLD_DELAY_MS);
  }

  /** Delete a set that isn't logged (hold its row), with an Undo. Later sets close up. */
  function deleteSet(ex: LoggerExercise, i: number) {
    const list = setsRef.current[ex.aweId] ?? ex.sets;
    const s = list[i];
    if (!s) return;
    if (s.done || s.setLogId) return void toast("Untick the set first to delete it");
    if (list.length <= 1) return void toast("An exercise keeps at least one set");
    // A saved set after it keeps its number, so only the unsaved ones after it can close up.
    if (list.slice(i + 1).some((x) => x.done || x.setLogId)) return void toast("Delete the sets after it first");
    const renumber = (l: LoggerSet[]) => l.map((x, j) => ({ ...x, setNumber: j + 1 }));
    apply({ ...setsRef.current, [ex.aweId]: renumber(list.filter((_, j) => j !== i)) });
    clearDrafts(store(), data.id, ex.aweId); // their set numbers no longer match
    toast(`Set ${s.setNumber} deleted`, {
      action: {
        label: "Undo",
        onClick: () => {
          const cur = setsRef.current[ex.aweId] ?? ex.sets;
          apply({ ...setsRef.current, [ex.aweId]: renumber([...cur.slice(0, i), s, ...cur.slice(i)]) });
        },
      },
    });
    afterChange(ex);
  }

  const finishRef = useRef<() => void>(() => {});
  // Ticks the server hasn't confirmed (the page reloaded or the app closed mid-save, or the
  // connection dropped): on the screen as tapped, with the values they were ticked with, and sent
  // again. On opening (before the finish check below) and whenever the connection comes back.
  function resendPending() {
    // Notes typed and not confirmed: back on the screen, and sent now with the exercise's lowest saved set (if it has one;
    // otherwise with its first tick).
    for (const [aweId, text] of Object.entries(pendingNotes(store(), data.id))) {
      const ex = data.exercises.find((e) => e.aweId === aweId);
      if (!ex) continue;
      if (notesRef.current[aweId] !== text) {
        notesRef.current = { ...notesRef.current, [aweId]: text };
        setNotes(notesRef.current);
      }
      if (text.trim() === sentNote(aweId).trim()) continue;
      const n = noteSetFor(setsRef.current[aweId] ?? ex.sets);
      if (n != null) persist(aweId, n);
    }
    // In set order, so a set added here and the one added after it come back in turn.
    const ticks = Object.entries(readPending(store(), data.id)).sort(([a], [b]) => Number(a.split(":")[1]) - Number(b.split(":")[1]));
    for (const [key, tick] of ticks) {
      const [aweId, n] = key.split(":");
      const setNumber = Number(n);
      let list = setsRef.current[aweId];
      const ex = data.exercises.find((e) => e.aweId === aweId);
      if (!list || !ex || !Number.isInteger(setNumber) || setNumber < 1) continue;
      // A set added on this phone (Add set) is past the list the page was given: grow the list to it, as Add set does.
      if (setNumber > list.length) {
        list = growTo(list, setNumber, { reps: ex.repMin, implements: ex.implements });
        apply({ ...setsRef.current, [aweId]: list });
      }
      const s = list.find((x) => x.setNumber === setNumber);
      if (!s) continue;
      // Values typed into a cardio set not ticked yet: back on the screen, never sent. Once the set is ticked or saved
      // (here or on another device), the draft is old news.
      if (tick.draft) {
        if (s.done || s.setLogId) clearPending(store(), data.id, key);
        else if (tickDiffers(tick, s))
          apply({ ...setsRef.current, [aweId]: (list as LoggerSet[]).map((x) => (x.setNumber === setNumber ? { ...x, reps: tick.reps ?? x.reps, distanceM: tick.distanceM ?? null, level: tick.level ?? null } : x)) });
        continue;
      }
      // A value edited after the tick and not saved yet (a distance, a level, a weight) is sent again too.
      const differs = tickDiffers(tick, s);
      const serverHasIt = !differs && (serverDone.current.has(key) ? serverDone.current.get(key) === tick.done && !!s.setLogId : s.done === tick.done && !!s.setLogId);
      if (serverHasIt) {
        clearPending(store(), data.id, key, tick.done);
        continue;
      }
      if (!serverDone.current.has(key)) serverDone.current.set(key, s.setLogId ? s.done : false);
      if (s.done !== tick.done || differs) {
        apply({
          ...setsRef.current,
          [aweId]: (list as LoggerSet[]).map((x) =>
            x.setNumber === setNumber
              ? {
                  ...x,
                  done: tick.done,
                  weight: tick.weight !== undefined ? tick.weight : x.weight,
                  reps: tick.reps !== undefined ? tick.reps : x.reps,
                  implements: tick.implements !== undefined ? tick.implements : x.implements,
                  ...(tick.distanceM !== undefined && { distanceM: tick.distanceM }),
                  ...(tick.level !== undefined && { level: tick.level }),
                }
              : x
          ),
        });
      }
      replay.current.add(key); // sent again after a reload or a dropped connection
      persist(aweId, setNumber);
    }
  }
  const summaryRef = useRef(false);
  summaryRef.current = summary != null;
  const onOnline = useRef(() => {});
  onOnline.current = () => {
    setNoSignal(false);
    resendPending();
    // A finish tapped while offline goes through now.
    queue.current.then(() => {
      if (!summaryRef.current && queuedFinish(store(), data.id)) return void finishRef.current();
    });
  };
  useEffect(() => {
    const t = setTimeout(() => {
      resendPending();
      land();
      // A finish queued while offline, and the page opened again (or the app reloaded on reconnect): send it.
      if (queuedFinish(store(), data.id) && navigator.onLine) queue.current.then(() => finishRef.current());
    }, 0);
    const online = () => onOnline.current();
    window.addEventListener("online", online);
    return () => {
      clearTimeout(t);
      window.removeEventListener("online", online);
    };
    // Once, on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function addSet(ex: LoggerExercise) {
    const list = setsRef.current[ex.aweId] ?? ex.sets;
    apply({ ...setsRef.current, [ex.aweId]: growTo(list, list.length + 1, { reps: ex.repMin, implements: ex.implements }) });
  }

  /** Sets still unsaved on the phone (not typed-but-unticked cardio values), as `aweId:setNumber`. */
  const unsavedKeys = () =>
    Object.entries(readPending(store(), data.id))
      .filter(([, t]) => !t.draft)
      .map(([k]) => k);
  async function settleSets(): Promise<string[]> {
    const until = Date.now() + FINISH_WAIT_MS;
    while (navigator.onLine && unsavedKeys().length && Date.now() < until) {
      if (retryTimer.current) {
        clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
      resendPending();
      await queue.current;
      if (!unsavedKeys().length) break;
      await new Promise((r) => setTimeout(r, FINISH_POLL_MS));
    }
    return navigator.onLine ? unsavedKeys() : [];
  }
  function stuckMessage(keys: string[]) {
    const names = keys.map((k) => {
      const [aweId, n] = k.split(":");
      return `${data.exercises.find((e) => e.aweId === aweId)?.name ?? "A set"} set ${n}`;
    });
    const shown = names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
    return `${shown} ${names.length === 1 ? "hasn't" : "haven't"} saved yet. Tap Finish to try again.`;
  }

  function finish() {
    const loggedNow = () => data.exercises.some((e) => (setsRef.current[e.aweId] ?? e.sets).some((x) => x.done));
    // The finished screen shows at once, from what is on the phone; the saves and the finish go on behind it. If the
    // finish doesn't go through, it goes back to the logger with a message. (Waiting for them first took up to 2 s.)
    // Minutes from the session's stored start to this tap (lib/sessions/started-at). With no start yet (the first save hasn't
    // answered), 0: the finished screen leaves the length out, and the server counts from its own record.
    const tap = Date.now();
    const minutesAt = () => (startedAtRef.current ? minutesBetween(startedAtRef.current, tap) : 0);
    const localMinutes = minutesAt();
    if (loggedNow()) {
      setRest(null);
      setSummary({ minutes: localMinutes });
    }
    startFinish(async () => {
      try {
        // The last ticks may still be saving: wait for them, and finish only if they all stuck.
        await queue.current;
        // Sets whose save failed have left the queue and wait to be sent again: send them now and wait (a few seconds at most).
        // Any still unsaved stops the finish, and the message says which. Real offline skips this: the finish queues.
        const stuck = await settleSets();
        if (stuck.length) {
          setSummary(null);
          toast.error(stuckMessage(stuck));
          return;
        }
        // Everything logged, or finished early with at least one set logged.
        if (!loggedNow()) return void setSummary(null);
        const res = await sendFinish({
          send: (m) => actions.finishWorkout({ assignedWorkoutId: data.id, durationMin: data.status === "LOGGED" || m <= 0 ? undefined : m }),
          storage: store(),
          workoutId: data.id,
          // The saves above may have brought the start.
          minutes: minutesAt(),
          isOffline: isNetworkError,
        });
        if (res.kind === "done") {
          setFinishQueued(false);
          setRest(null);
          setSummary({ minutes: res.minutes });
        } else if (res.kind === "queued") {
          setSummary(null);
          setNoSignal(true);
          setFinishQueued(true);
        } else {
          setSummary(null);
          toast.error("Couldn't finish the workout. Please try again.");
        }
      } catch {
        setSummary(null);
        toast.error("Couldn't finish the workout. Please try again.");
      }
    });
  }

  /** Finish tapped: nothing logged does nothing; all logged finishes now; some unlogged asks once. */
  const [confirmFinish, setConfirmFinish] = useState<number | null>(null);
  function tapFinish() {
    const act = finishAction(data.exercises.map((e) => listOf(e).map((x) => x.done)));
    if (act.kind === "none") return;
    setRest(null);
    if (act.kind === "confirm") return void setConfirmFinish(act.unlogged);
    finish();
  }

  /** "Mark remaining and finish": every unlogged set is logged as it stands (its prescribed weight and reps; blank if it has none), then the workout finishes. A weighted lift with no weight stops it: the rest are logged and one line says which. */
  function markRemainingAndFinish() {
    const groups = exercises
      .map((ex) => ({ ex, idx: bulkIndices((setsRef.current[ex.aweId] ?? ex.sets).map((x) => x.done), "check") }))
      .filter((g) => g.idx.length > 0);
    if (groups.length && !checkBulk(groups)) return;
    setRest(null);
    finish();
  }

  finishRef.current = finish;

  // ── Derived numbers ───────────────────────────────────────────────────────
  const all = data.exercises.flatMap((e) => listOf(e));
  const doneCount = all.filter((s) => s.done).length;
  const totalCount = all.length;
  // A timed or cardio exercise's reps are seconds: it adds no weight lifted.
  const volume = Math.round(loggedVolume(data.exercises.map((e) => ({ unit: e.unit, sets: listOf(e) }))));
  /** The workout's parts in the order they're done, each exercise with its badge ("1A", "2", "W", "C"). */
  const blocks = useMemo(
    () =>
      parts(structure(exercises, (e) => e.role)).map((p) => ({
        section: p.key,
        title: p.title,
        items: p.items.map((it) => ({ ex: exercises[it.index], label: it.label ?? (p.key === WARMUP ? "W" : "C") })),
      })),
    [exercises]
  );
  // ── Where it opens ──────────────────────────────────────────────────────
  // Once the server's sets and the ticks kept on the phone are in (and again if the fresh read changes them), the card with
  // the first set not done in this session's order opens, and when the session has begun the screen goes to that set. Worked
  // out from what is on screen: nothing more is stored. Not once the athlete has touched or scrolled anything.
  const [landing, setLanding] = useState(0);
  const land = () => {
    if (!acted.current) setLanding((n) => n + 1);
  };
  useEffect(() => {
    const mark = () => (acted.current = true);
    const opts = { capture: true, passive: true, once: true } as const;
    for (const t of ["pointerdown", "wheel", "keydown"] as const) window.addEventListener(t, mark, opts);
    return () => {
      for (const t of ["pointerdown", "wheel", "keydown"] as const) window.removeEventListener(t, mark, opts);
    };
  }, []);
  useEffect(() => {
    if (!landing || acted.current || data.status === "LOGGED") return;
    const groups: Array<Array<{ id: string; done: boolean[] }>> = [];
    let lastKey = "";
    for (const b of blocks)
      for (const { ex } of b.items) {
        const g = groupOf(order, ex.aweId);
        const key = g.length > 1 ? g.join(",") : ex.aweId;
        const item = { id: ex.aweId, done: (setsRef.current[ex.aweId] ?? ex.sets).map((x) => x.done) };
        if (key === lastKey && groups.length) groups[groups.length - 1].push(item);
        else groups.push([item]);
        lastKey = key;
      }
    const target = firstUndone(groups);
    if (!target) return;
    setOpen(new Set([target.id]));
    if (!groups.some((g) => g.some((e) => e.done.some(Boolean)))) return; // nothing logged yet: the top of the page is the place
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const tick = document.querySelector<HTMLElement>(`section[data-exercise="${target.id}"] button[aria-label="Mark set ${target.setNumber} done"]`);
        (tick?.closest("li") ?? tick)?.scrollIntoView({ block: "center", behavior: "instant" });
      });
    });
    return () => cancelAnimationFrame(frame);
    // Only when asked to land (the screen's state at that moment is what counts).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landing]);

  const swapping = picker?.mode === "swap" ? data.exercises.find((e) => e.aweId === picker.aweId) ?? null : null;

  const wb = workoutBulk(data.exercises.map((e) => listOf(e).map((x) => x.done)));
  // The rest pill floats at the bottom. When a rest starts, the next set to log is moved above it if it would sit under it.
  const pillRef = useRef<HTMLDivElement>(null);
  const restFor = useRef<string | null>(null);
  const restStartedAt = rest ? rest.endsAt - rest.total * 1000 : 0;
  useEffect(() => {
    if (!restStartedAt) return;
    const id = requestAnimationFrame(() => {
      const pill = pillRef.current;
      // The next set to log in the exercise being logged (else the first one still to log).
      const tick =
        document.querySelector<HTMLElement>(`section[data-exercise="${restFor.current}"] button[aria-label^="Mark set"]`) ?? document.querySelector<HTMLElement>('button[aria-label^="Mark set"]');
      if (!pill || !tick) return;
      const row = tick.closest("li") ?? tick;
      // The pill's box is its full-width wrapper; its own rise animation only moves it down, so this is the final top.
      const top = window.innerHeight - pill.offsetHeight;
      const over = row.getBoundingClientRect().bottom - (top - 12);
      if (over > 0) window.scrollBy({ top: over, behavior: "instant" });
    });
    return () => cancelAnimationFrame(id);
  }, [restStartedAt]);
  const restLeft = rest ? (rest.endsAt - now) / 1000 : 0;
  // The running time: now minus the stored start. Nothing before the first set is saved.
  const elapsed = startedAt ? formatElapsed(elapsedMs(startedAt, now)) : null;


  // ── Done ──────────────────────────────────────────────────────────────────
  if (summary) {
    const recordList = Object.entries(records);
    const view = summaryView({ sets: doneCount, volume, minutes: summary.minutes });
    return (
      <div className="mx-auto flex min-h-[calc(100dvh-8rem)] max-w-xl flex-col pt-6 text-center md:pt-12">
        <span className="pop mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-signal text-bone">
          <Check className="h-8 w-8" strokeWidth={3} />
        </span>
        <h1 className="mt-6 font-display text-4xl leading-tight text-ink sm:text-5xl">{data.name}, done.</h1>

        {view.kind === "sentence" ? (
          <p className="mx-auto mt-8 max-w-sm text-[22px] leading-snug text-ink-soft">
            {view.parts.map((p, i) => (p.strong ? <strong key={i} className="tnum font-semibold text-ink">{p.text}</strong> : <span key={i}>{p.text}</span>))}
          </p>
        ) : (
          <div className="mt-10 flex justify-center gap-12">
            {view.tiles.map((t) => (
              <div key={t.label}>
                <p className="tnum text-[56px] font-semibold leading-none tracking-[-0.04em] text-ink">
                  {t.value}
                  {t.unit && <span className="ml-1.5 text-[20px] font-medium tracking-normal text-ink-mute">{t.unit}</span>}
                </p>
                <p className="mt-2 text-[13px] font-semibold uppercase tracking-[0.1em] text-ink-mute">{t.label}</p>
              </div>
            ))}
          </div>
        )}

        {recordList.length > 0 && (
          <ul className="mt-10 divide-y divide-line border-y border-line text-left">
            {recordList.map(([key, label]) => {
              const ex = data.exercises.find((e) => key.startsWith(e.aweId));
              return (
                <li key={key} className="flex items-baseline justify-between gap-3 py-3 text-[15px]">
                  <span className="flex min-w-0 items-center gap-2">
                    <Medal className="h-4 w-4 shrink-0 text-gold" />
                    <ExerciseName name={ex?.name ?? ""} className="font-medium text-ink" />
                  </span>
                  <span className="tnum shrink-0 text-ink-soft">{label}</span>
                </li>
              );
            })}
          </ul>
        )}

        {/* The coach's note first (what the athlete wants to read), their own under it. */}
        {data.coachNote && (
          <section aria-label="Coach's note" className="mt-8 rounded-2xl border border-signal/30 bg-signal/10 px-4 py-3 text-left">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-signal">Coach&apos;s note</h2>
            <p className="mt-1 whitespace-pre-line text-[15px] leading-relaxed text-ink">{data.coachNote}</p>
          </section>
        )}
        {actions.saveNote && <MySessionNote assignedWorkoutId={data.id} initial={data.myNote} save={actions.saveNote} />}

        <div className="mt-auto pt-10">
          <Link href={`${base}/progress`} className="press flex h-14 w-full items-center justify-center rounded-2xl bg-dusk-button text-[17px] font-semibold text-dusk-button-text hover:bg-dusk-button/90">
            Done — see your progress
          </Link>
        </div>
      </div>
    );
  }

  const section = "scroll-mt-28 rounded-2xl border border-line bg-paper";
  return (
    <div className="-mt-5 md:mt-0">
      {/* ── Header ───────────────────────────────────────────────────── */}
      <div className="sticky top-0 z-20 -mx-4 border-b border-line bg-bone/90 px-4 pb-3 pt-3 backdrop-blur-xl sm:-mx-8 sm:px-8 md:top-16">
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => pushOrLoad((h) => router.push(h), `${base}/today`)} aria-label="Back to Today" className="press -ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-ink/5">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => setSwitching(true)} className="press flex min-w-0 flex-1 items-center gap-1.5 rounded-xl py-1 text-left">
            <span className="min-w-0">
              <span className="block font-display text-[22px] leading-[1.15] text-ink [overflow-wrap:anywhere]">{data.name}</span>
              <span className="tnum block truncate text-xs text-ink-mute">
                {doneCount}/{totalCount} sets{data.status === "LOGGED" ? " · logged" : elapsed ? " · " : ""}
                {data.status !== "LOGGED" && elapsed && (
                  <span suppressHydrationWarning data-testid="logger-clock">
                    {elapsed}
                  </span>
                )}{" "}
                · Week {data.week}
                {data.deloadWeek ? " · Lighter week" : ""}
              </span>
            </span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 text-ink-mute" />
          </button>
          {finishing && <Loader2 className="h-5 w-5 shrink-0 animate-spin text-ink-mute" aria-label="Finishing" />}
          {data.status !== "LOGGED" && !finishQueued && (
            <button type="button" onClick={tapFinish} disabled={finishing || doneCount === 0} className="press h-11 shrink-0 rounded-full px-3 text-[15px] font-semibold text-signal disabled:text-ink-mute disabled:opacity-60">
              Finish
            </button>
          )}
          {data.status !== "LOGGED" && wb && (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="More" className="press -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-ink/5">
                <MoreHorizontal className="h-5 w-5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[180px]">
                <DropdownMenuItem className="min-h-11" onClick={() => {
                    setConfirmAll({ mode: wb.mode, count: wb.count });
                  }}>
                  {wb.mode === "check" ? "Check all sets" : "Uncheck all"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink/10">
          <div className="h-full rounded-full bg-signal transition-[width] duration-500 ease-out" style={{ width: `${totalCount ? (doneCount / totalCount) * 100 : 0}%` }} />
        </div>
        {(noSignal || retrying) && (
          <p role="status" className="mt-2 text-[12px] leading-tight text-ink-mute">
            {noSignal
              ? finishQueued
                ? "Offline. Finishes when you're back."
                : "Offline. Sets save when you're back."
              : "Couldn't reach the server. Trying again."}
          </p>
        )}
      </div>

      {/* ── The exercises: tap a header to fold or open; hold it to move the card ───── */}
      <div className="mt-4 space-y-4">
        {data.note && <p className="rounded-xl border border-line bg-paper px-4 py-3 text-sm leading-relaxed text-ink-soft">{data.note}</p>}
        {data.lastAdded && !data.coachPlan && data.status !== "LOGGED" && actions.addLastTime && (
          <AddedLastTime
            workoutId={data.id}
            names={data.lastAdded.exercises.map((e) => e.name)}
            canPlan
            busy={busy}
            onAdd={async (fromNowOn) => {
              const addLastTime = actions.addLastTime!;
              const exerciseIds = data.lastAdded!.exercises.map((e) => e.exerciseId);
              await queue.current; // sets already tapped are saved first
              const res = await addLastTime({ workoutId: data.id, fromNowOn, exerciseIds }).catch(() => ({ ok: false as const, error: "Couldn't save that change. Please try again." }));
              if (!res.ok) {
                toast.error(res.error);
                return false;
              }
              toast.success(addedToast(res));
              router.refresh();
              return true;
            }}
          />
        )}

        <div ref={drag.listRef} className="relative space-y-4">
          <DragStatus message={drag.status} />
          <SupersetOutline box={drag.groupBox} />
          {drag.lineTop != null && (
            <div aria-hidden className="pointer-events-none absolute -left-1 -right-1 z-20 flex items-center" style={{ top: drag.lineTop - 1.5 }}>
              <span className="h-2 w-2 shrink-0 rounded-full bg-dusk-teal" />
              <span className="h-[3px] flex-1 rounded-full bg-dusk-teal" />
              <span className="h-2 w-2 shrink-0 rounded-full bg-dusk-teal" />
            </div>
          )}
          {blocks.map((block, bi) => {
            if (block.items.length === 0) return null;
            // No block headings: each card's label ("1A: Bench Press") shows the grouping.
            const isPart = block.section === WARMUP || block.section === COOLDOWN;
            return (
              <div key={bi} className="space-y-2">
                {isPart && <PartDivider title={block.title} />}
                {block.items.map(({ ex, label }) => {
                  const list = listOf(ex);
                  const timed = ex.unit === "secs";
                  const unit = timed ? "sec" : "reps";
                  if (!open.has(ex.aweId)) {
                    const logged = list.filter((x) => x.done).length;
                    return (
                      <section key={ex.aweId} data-exercise={ex.aweId} style={drag.styleFor(ex.aweId)} className={section}>
                        {/* From a desktop width, a grip (mouse drag, or the keyboard); a phone holds the row, as before. */}
                        <div className="flex items-center" data-drag-header="">
                          <DragHandle props={drag.handle(ex.aweId, ex.name)} className="hidden md:flex" />
                          <div className="min-w-0 flex-1">
                            <FoldedRow label={label} name={ex.name} logged={logged} total={list.length} unsaved={list.some((s) => `${ex.aweId}:${s.setNumber}` in unsaved)} onOpen={() => setOpenFor(ex.aweId, true)} hold={drag.bind(ex.aweId)} />
                          </div>
                        </div>
                        <MoveButtons name={ex.name} {...moves(ex.aweId)} />
                      </section>
                    );
                  }
                  return (
                    <section key={ex.aweId} data-exercise={ex.aweId} style={drag.styleFor(ex.aweId)} className={cn(section, "px-3 pb-3 pt-2")}>
                      <div
                        {...drag.bind(ex.aweId)}
                        data-drag-header=""
                        onClick={(e) => {
                          // A tap folds the card; its own buttons (the picture, the ⋯) do their own thing.
                          if (!(e.target as HTMLElement).closest("button, [role=menu], [role=menuitem]")) setOpenFor(ex.aweId, false);
                        }}
                        className="mb-1 flex cursor-pointer select-none items-center gap-2 [-webkit-touch-callout:none]"
                      >
                        <DragHandle props={drag.handle(ex.aweId, ex.name)} className="-ml-1 hidden md:flex" />
                        <ExerciseThumb picture={ex.picture} name={ex.name} />
                        <div className="min-w-0 flex-1">
                          <ExerciseName as="h3" name={labelled(label, ex.name)} className="text-[17px] font-semibold leading-tight text-ink" />
                          <p className="mt-0.5 text-[12px] leading-tight text-ink-mute">
                            {list.length} × {timed ? durationRange(ex.repMin, ex.repMax) : `${ex.repMin === ex.repMax ? ex.repMax : `${ex.repMin}–${ex.repMax}`} ${unit}`}
                          </p>
                          {/* Only a first time (nothing to go on) and "at the top once, one more to go up" get a word of guidance; a hold is timed, so it never asks for "N reps". */}
                          {(ex.target.kind === "first" || ex.target.oneMore) && <p className="mt-0.5 text-[12px] leading-snug text-ink-mute">{ex.target.reason}</p>}
                          {/* The coach's note on the exercise, as written. */}
                          {ex.note && <p className="mt-1 text-[13px] leading-snug text-ink-soft">{ex.note}</p>}
                        </div>
                        <DropdownMenu>
                          <DropdownMenuTrigger aria-label={`More for ${ex.name}`} disabled={busy} className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-soft hover:bg-ink/5">
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-5 w-5" />}
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="min-w-[180px]">
                            <DropdownMenuItem className="min-h-11" onClick={() => setPicker({ mode: "swap", aweId: ex.aweId })}>Swap</DropdownMenuItem>
                            {/* A coach's plan stays the coach's: swap, but no retargeting or removing. */}
                            {!data.coachPlan && <DropdownMenuItem className="min-h-11" onClick={() => setEditingTarget(ex.aweId)}>Change target</DropdownMenuItem>}
                            {!data.coachPlan && data.exercises.length > 1 && (
                              <DropdownMenuItem onClick={() => setConfirmRemove(ex.aweId)} className="min-h-11 text-destructive focus:text-destructive">
                                Remove
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                      <MoveButtons name={ex.name} {...moves(ex.aweId)} />

                      {confirmRemove === ex.aweId && (
                        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                          <span className="text-ink-soft">{list.some((x) => x.done) ? "Remove? Logged sets stay in your history." : "Remove from this workout?"}</span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setConfirmRemove(null);
                              change(() => actions.planRemoveExercise({ aweId: ex.aweId, workoutId: data.id }), `${ex.name} removed`);
                            }}
                            className="press min-h-11 rounded-lg bg-dusk-button px-3 font-semibold text-dusk-button-text"
                          >
                            Remove
                          </button>
                          <button type="button" onClick={() => setConfirmRemove(null)} className="press min-h-11 rounded-lg px-3 font-medium text-ink-soft">
                            Keep
                          </button>
                        </div>
                      )}
                      {editingTarget === ex.aweId && (
                        <div className="mb-2">
                          <TargetEditor
                            initial={{ sets: list.length, repMin: ex.repMin, repMax: ex.repMax, weight: ex.target.kind === "custom" ? ex.target.weight : null }}
                            unit={ex.unit}
                            bare={ex.timedKind === "steady" ? "min" : "sec"}
                            loaded={ex.loaded}
                            onCancel={() => setEditingTarget(null)}
                            onSave={async (values) => {
                              setEditingTarget(null);
                              change(() => actions.planSetTargets({ aweId: ex.aweId, workoutId: data.id, ...values }), "Target updated for this session");
                            }}
                          />
                        </div>
                      )}

                      {/* "Last time": this exercise's previous time, distance and level (cardio), and its note. */}
                      <LastTimeLine last={ex.lastTime ?? null} unit={unitFor(ex)} levelLabel={ex.cardio?.levelLabel ?? null} className="mb-2" />
                      {ex.cardio ? (
                        <ul className="space-y-3">
                          {list.map((s, i) => (
                            <li key={s.setNumber}>
                              <HoldRow onHold={() => deleteSet(ex, i)} className="block">
                                <CardioSetRow
                                  setNumber={s.setNumber}
                                  cardio={ex.cardio!}
                                  value={{ seconds: s.reps, distanceM: s.distanceM ?? null, level: s.level ?? null }}
                                  done={s.done}
                                  onChange={(p) =>
                                    edit(ex, i, {
                                      ...(p.seconds !== undefined && { reps: p.seconds == null ? null : Math.round(p.seconds) }),
                                      ...(p.distanceM !== undefined && { distanceM: p.distanceM }),
                                      ...(p.level !== undefined && { level: p.level }),
                                    })
                                  }
                                  onToggleDone={() => toggle(ex, i)}
                                  unit={unitFor(ex)}
                                  onUnitChange={(u) => setUnits((cur) => ({ ...cur, [ex.aweId]: u }))}
                                  showLevel
                                  bare={ex.timedKind === "work" ? "sec" : "min"}
                                  settled={settled}
                                  unsaved={`${ex.aweId}:${s.setNumber}` in unsaved}
                                />
                              </HoldRow>
                              {!s.done && list.length > 1 && (
                                <button type="button" onClick={() => deleteSet(ex, i)} className="sr-only focus:not-sr-only focus:mt-1 focus:inline-flex focus:rounded-lg focus:px-3 focus:py-2 focus:text-sm">
                                  Delete set {s.setNumber}
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                      <ul className="space-y-2">
                        {list.map((s, i) => {
                          const record = records[`${ex.aweId}:${s.setNumber}`];
                          const key = `${ex.aweId}:${s.setNumber}`;
                          const showButtons = i === list.findIndex((x) => !x.done) || armed === key;
                          return (
                            <li key={s.setNumber}>
                              <HoldRow onHold={() => deleteSet(ex, i)} className="flex items-center gap-1.5">
                                <span className={cn("tnum w-4 shrink-0 text-center text-sm font-semibold", s.done ? "text-signal" : "text-ink-mute")}>{s.setNumber}</span>
                                {ex.loaded && <Stepper value={s.weight} step={ex.increment || 5} unit="lb" label={`Set ${s.setNumber} weight`} dim={s.done} muted={!s.done && filled.has(`${ex.aweId}:${s.setNumber}`)} settled={settled} showButtons={showButtons} onArm={() => setArmed(key)} onChange={(v) => edit(ex, i, { weight: v })} bodyweight={{ on: s.weight === 0, toggle: () => edit(ex, i, { weight: s.weight === 0 ? (list.find((x) => (x.weight ?? 0) > 0)?.weight ?? null) : 0 }) }} perHand={ex.implements == null ? undefined : { on: s.implements === 2, toggle: () => settled() && edit(ex, i, { implements: s.implements === 2 ? 1 : 2 }) }} />}
                                {timed ? (
                                  <DurationStepper value={s.reps} bare={ex.timedKind === "steady" ? "min" : "sec"} label={`Set ${s.setNumber} time`} dim={s.done} settled={settled} showButtons={showButtons} onArm={() => setArmed(key)} onChange={(v) => edit(ex, i, { reps: v == null ? null : Math.round(v) })} />
                                ) : (
                                  <Stepper value={s.reps} step={1} unit={unit} label={`Set ${s.setNumber} reps`} dim={s.done} settled={settled} showButtons={showButtons} onArm={() => setArmed(key)} onChange={(v) => edit(ex, i, { reps: v == null ? null : Math.round(v) })} />
                                )}
                                <button
                                  type="button"
                                  onClick={() => toggle(ex, i)}
                                  aria-pressed={s.done}
                                  aria-label={s.done ? `Set ${s.setNumber} done — tap to undo` : `Mark set ${s.setNumber} done`}
                                  style={{ transition: "none", ...(s.done && record != null ? RECORD_RING : null) }}
                                  className={cn(
                                    "press relative flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-2xl border",
                                    s.done ? "border-signal bg-signal text-bone" : "border-line bg-paper text-ink-mute hover:border-signal hover:text-signal"
                                  )}
                                >
                                  <Check className="h-6 w-6" strokeWidth={3} />
                                  <UnsavedDot show={`${ex.aweId}:${s.setNumber}` in unsaved} />
                                </button>
                              </HoldRow>
                              {/* What the coach wrote for this set beyond weight and reps: the target RPE, the rest after it, a note. */}
                              {s.plan && (
                                <p className="tnum ml-[26px] mt-1 text-[12px] leading-snug text-ink-mute">
                                  {[s.plan.rpe != null && `RPE ${s.plan.rpe}`, s.plan.rest != null && clock(s.plan.rest)].filter(Boolean).join(" · ")}
                                  {s.plan.note && <span className="text-ink-soft">{s.plan.rpe != null || s.plan.rest != null ? " · " : ""}{s.plan.note}</span>}
                                </p>
                              )}
                              {!s.done && list.length > 1 && (
                                <button type="button" onClick={() => deleteSet(ex, i)} className="sr-only focus:not-sr-only focus:mt-1 focus:inline-flex focus:rounded-lg focus:px-3 focus:py-2 focus:text-sm">
                                  Delete set {s.setNumber}
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      )}
                      <button type="button" onClick={() => addSet(ex)} disabled={busy} className="press mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-line-strong text-[14px] font-medium text-ink-soft hover:text-ink">
                        <Plus className="h-4 w-4" /> Add set
                      </button>
                      <div className="mt-2 flex items-center gap-1">
                        {data.status !== "LOGGED" && exerciseBulk(list.map((x) => x.done)) && (
                          <CheckAllButton mode={exerciseBulk(list.map((x) => x.done))!} name={ex.name} onClick={() => bulkOne(ex, exerciseBulk(list.map((x) => x.done))!)} />
                        )}
                      </div>
                      {/* One note per exercise per session, on any exercise: saved with the exercise's sets, never on its own. */}
                      <ExerciseNote value={notes[ex.aweId] ?? ""} onChange={(v) => changeNote(ex, v)} onCommit={() => commitNote(ex)} className="mt-1" />
                    </section>
                  );
                })}
              </div>
            );
          })}
        </div>

        <PendingExercises pending={offline.pending} />
        {/* Room under the last card, so the floating rest pill never has to sit on a set. */}
        <div aria-hidden className="h-20" />

        <button
          type="button"
          onClick={() => setPicker({ mode: "add" })}
          disabled={busy}
          className="press flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-ink/15 text-sm font-medium text-ink-mute hover:border-ink/30 hover:text-ink"
        >
          <Plus className="h-4 w-4" /> Add an exercise
        </button>

        {/* The way out, at the bottom where the last set leaves you: one big block of colour. */}
        <button
          type="button"
          onClick={tapFinish}
          disabled={finishing || doneCount === 0}
          className="press mt-4 flex h-16 w-full items-center justify-center rounded-2xl bg-signal text-[19px] font-bold text-bone shadow-sm disabled:opacity-40"
        >
          {finishing ? <Loader2 className="h-5 w-5 animate-spin" aria-label="Finishing" /> : "Finish workout"}
        </button>
      </div>

      {/* ── Rest timer ───────────────────────────────────────────────── */}
      {rest && (
        <div ref={pillRef} className="sheet-up fixed inset-x-0 bottom-0 z-40 flex justify-center px-4" style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)" }}>
          <div className="relative flex w-full max-w-sm items-center gap-3 overflow-hidden rounded-full border border-line-strong bg-dusk-raised py-2 pl-5 pr-2 text-ink shadow-[0_20px_40px_-16px_rgba(0,0,0,0.7)]">
            <div className="absolute inset-y-0 left-0 bg-signal/35 transition-[width] duration-500 ease-linear" style={{ width: `${Math.max(0, Math.min(100, (restLeft / rest.total) * 100))}%` }} />
            <Timer className="relative h-4 w-4 text-ink-soft" />
            <p className="relative flex-1 text-sm text-ink-soft">
              Rest <span className="tnum ml-1 text-xl font-semibold text-ink">{clock(restLeft)}</span>
            </p>
            <button type="button" onClick={() => setRest({ endsAt: rest.endsAt + 15000, total: rest.total + 15 })} className="press tnum relative h-11 rounded-full bg-ink/10 px-3.5 text-sm font-semibold hover:bg-ink/20">
              +15s
            </button>
            <button type="button" onClick={() => setRest(null)} className="press relative h-11 rounded-full bg-dusk-button px-4 text-sm font-semibold text-dusk-button-text">
              Skip
            </button>
          </div>
        </div>
      )}

      {picker && (
        <ExercisePicker
          title={picker.mode === "add" ? "Add an exercise" : `Swap ${swapping?.name ?? ""}`}
          exclude={data.exercises.map((e) => e.exerciseId)}
          suggestLike={swapping?.slug ?? null}
          onClose={() => setPicker(null)}
          onOffline={(name) => offline.add(name, picker.mode === "swap" ? { mode: "swap", aweId: picker.aweId } : { mode: "add" })}
          onPick={(chosen) => {
            const at = picker;
            setPicker(null);
            if (at.mode === "add") {
              change(async () => {
                const res = await actions.planAddExercise({ workoutId: data.id, exerciseId: chosen.id, session: true });
                if (res.ok) jumpTo.current = res.aweId;
                return res;
              }, `${chosen.name} added`);
            } else {
              swapped.current.add(at.aweId);
              change(() => actions.planSwapExercise({ aweId: at.aweId, workoutId: data.id, exerciseId: chosen.id }), `Swapped for ${chosen.name}`);
            }
          }}
        />
      )}

      {/* ── Finish with sets still unlogged: asked once (the same sheet as the coach's) ── */}
      {confirmFinish != null && (
        <FinishSheet
          unlogged={confirmFinish}
          onCancel={() => setConfirmFinish(null)}
          onPartial={() => {
            setConfirmFinish(null);
            finish();
          }}
          onMark={() => {
            setConfirmFinish(null);
            markRemainingAndFinish();
          }}
        />
      )}

      {keepAsk != null && <KeepSupersetSheet split={keepAsk.kind === "split"} onToday={() => setKeepAsk(null)} onKeep={() => keepSuperset(keepAsk)} />}

      {confirmAll != null && (
        <CheckAllSheet
          mode={confirmAll.mode}
          count={confirmAll.count}
          onCancel={() => setConfirmAll(null)}
          onConfirm={() => {
            const mode = confirmAll.mode;
            setConfirmAll(null);
            bulkAll(mode);
          }}
        />
      )}

      {/* ── Workout switcher ─────────────────────────────────────────── */}
      {switching && (
        <div className="fade-in fixed inset-0 z-50 flex items-end justify-center bg-night/40 backdrop-blur-sm sm:items-center" onClick={() => setSwitching(false)}>
          <SheetLock />
          <div className="sheet-up w-full max-w-md rounded-t-[28px] bg-bone p-5 sm:rounded-[28px]" style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)" }} role="dialog" aria-modal="true" aria-label="Switch workout" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div>
                <p className="eyebrow">Week {data.week}</p>
                <h2 className="font-display text-3xl text-ink">Switch workout</h2>
              </div>
              <button type="button" onClick={() => setSwitching(false)} aria-label="Close" className="press flex h-11 w-11 items-center justify-center rounded-full bg-ink/5 text-ink-soft">
                <X className="h-5 w-5" />
              </button>
            </div>
            <ul className="mt-4 space-y-2">
              {data.siblings.map((w) => {
                const here = w.id === data.id;
                return (
                  <li key={w.id}>
                    <Link
                      href={`${base}/workouts/${w.id}`}
                      onClick={() => setSwitching(false)}
                      aria-current={here ? "page" : undefined}
                      className={cn("press flex items-center gap-3 rounded-2xl border bg-paper p-3.5", here ? "border-ink" : "border-line hover:border-ink/20")}
                    >
                      <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full", w.status === "LOGGED" ? "bg-signal text-bone" : "bg-ink/5 text-ink-mute")}>
                        {w.status === "LOGGED" ? <Check className="h-4 w-4" strokeWidth={3} /> : <ArrowRight className="h-4 w-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-ink">{w.name}</span>
                        <span className="block text-[13px] text-ink-mute">{here ? "You're here" : w.status === "LOGGED" ? "Logged" : w.status === "SKIPPED" ? "Skipped" : "Not done yet"}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <Link href={`${base}/plan`} className="press mt-3 flex h-12 items-center justify-center rounded-2xl text-sm font-semibold text-signal hover:bg-signal/5">
              See the full plan
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * A set's row. Holding it deletes the set (not on a field, a +/− or the check, so a slow tap on
 * those still does its own thing). The tap that ends a hold is swallowed.
 */
function HoldRow({ onHold, className, children }: { onHold: () => void; className: string; children: React.ReactNode }) {
  const press = useLongPress(onHold);
  return (
    <div
      className={cn(className, "select-none [-webkit-touch-callout:none]")}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("input, button")) return;
        press.onPointerDown(e);
      }}
      onPointerUp={press.onPointerUp}
      onPointerLeave={press.onPointerLeave}
      onPointerCancel={press.onPointerCancel}
      onContextMenu={press.onContextMenu}
      onClickCapture={(e) => {
        press.onClick(e);
        if (e.defaultPrevented) e.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}


/** "1A: Bench Press". Warm-up and cool-down exercises are just their name (the divider says which). */
function labelled(label: string, name: string): string {
  return label === "W" || label === "C" || !label ? name : `${label}: ${name}`;
}

/** The thin divider above the Warm-up and the Cool-down. */
function PartDivider({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-2 pt-1">
      <span className="text-[11px] font-semibold uppercase tracking-widest text-ink-mute">{title}</span>
      <div className="h-px flex-1 bg-line" />
    </div>
  );
}

/** Up, Down and "superset with the one above" for a screen reader or keyboard: the drag, as buttons. Hidden until focused. */
function MoveButtons({ name, up, down, merge }: { name: string; up: () => void; down: () => void; merge?: () => void }) {
  const cls = "rounded-lg border border-line-strong px-3 py-2 text-[13px] font-medium text-ink";
  return (
    <div className="sr-only flex gap-2 px-3 pb-2 focus-within:not-sr-only">
      <button type="button" onClick={up} className={cls}>
        Move {name} up
      </button>
      <button type="button" onClick={down} className={cls}>
        Move {name} down
      </button>
      {merge && (
        <button type="button" onClick={merge} className={cls}>
          Superset {name} with the one above
        </button>
      )}
    </div>
  );
}

/** A folded exercise: one row with its name, a tick when every set is logged or "2/3" when some are. Tap to open; hold to move. */
function FoldedRow({ label, name, logged, total, unsaved, onOpen, hold }: { label: string; name: string; logged: number; total: number; /** A set inside it hasn't saved. */ unsaved: boolean; onOpen: () => void; hold: React.HTMLAttributes<HTMLElement> }) {
  const done = total > 0 && logged === total;
  return (
    <button type="button" {...hold} onClick={onOpen} aria-expanded={false} aria-label={`Open ${name}`} className="press flex min-h-12 w-full select-none items-center gap-2 py-1.5 pl-3.5 pr-1.5 text-left [-webkit-touch-callout:none]">
      <ExerciseName name={labelled(label, name)} inControl className="min-w-0 flex-1 text-[16px] font-semibold leading-snug text-ink" />
      {done ? (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-signal/20 text-signal">
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
          <span className="sr-only">Every set logged</span>
        </span>
      ) : logged > 0 ? (
        <span className="tnum shrink-0 text-[13px] font-semibold text-ink-soft">
          {logged}/{total}
          <span className="sr-only"> sets logged</span>
        </span>
      ) : null}
      <span className="relative flex h-8 w-8 shrink-0 items-center justify-center text-ink-mute">
        <ChevronDown className="h-4 w-4" />
        <UnsavedDot show={unsaved} />
      </span>
    </button>
  );
}
