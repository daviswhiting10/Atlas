"use client";

import { PendingLink } from "@/components/nav/PendingLink";
import { DifferentWorkout, type SwitchRow } from "@/components/athlete/DifferentWorkout";
import { useNow } from "@/hooks/use-now";
import { elapsedMs, formatElapsed } from "@/lib/athlete/elapsed";

export type HeroWorkout = { id: string; name: string; week: number; exerciseCount: number; estMinutes: number };

const label = "text-[13px] font-semibold uppercase tracking-[0.1em] text-ink-mute";
const button = "press mt-8 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-dusk-button text-[15px] font-semibold text-dusk-button-text hover:bg-dusk-button/90 sm:max-w-sm";

/**
 * The card's contents on Today, in one of three states, from plain props (no fetching):
 *  - "start": nothing started. Start, and "Do a different workout" under it.
 *  - "resume": a session was started and not finished. Resume, with the running time; no switching until it is finished.
 *    The time is `now - startedAt` (lib/athlete/elapsed), refreshed each second and the moment the app comes back.
 *  - "upNext": a plan workout was finished today and this is the next one. As "start", labelled "Up next".
 * TodayScreen draws the section around it and the "done today" lines above it.
 */
export function TodayHero({
  state,
  workout,
  lighterWeek = false,
  startedAt = null,
  setsDone,
  setsTotal,
  switchRows = [],
  base = "",
  now: initialNow,
}: {
  state: "start" | "resume" | "upNext";
  workout: HeroWorkout;
  lighterWeek?: boolean;
  /** resume: when the session was started (an ISO instant, the stored start). */
  startedAt?: string | null;
  /** resume: sets checked so far, and in all (both or neither). */
  setsDone?: number;
  setsTotal?: number;
  /** start and upNext: the workouts still to do for "Do a different workout" (none: no link). */
  switchRows?: SwitchRow[];
  base?: string;
  /** The clock the server drew with (ms), so the first paint matches. */
  now?: number;
}) {
  const resuming = state === "resume";
  const now = useNow(resuming, initialNow);
  const running = formatElapsed(elapsedMs(startedAt, now));
  const href = `${base}/workouts/${workout.id}`;
  return (
    <>
      <p className={label}>
        {resuming ? "In progress · " : state === "upNext" ? "Up next · " : ""}Week {workout.week}
        {lighterWeek ? " · Lighter week" : ""}
      </p>
      <h2 className="mt-3 text-[40px] font-semibold leading-none tracking-[-0.04em] text-ink [overflow-wrap:anywhere]">{workout.name}</h2>
      <p className="tnum mt-3 text-[15px] text-ink-mute">
        {resuming && setsDone != null && setsTotal != null ? `${setsDone} of ${setsTotal} sets` : `${workout.exerciseCount} exercises · ${workout.estMinutes} min`}
      </p>
      {resuming ? (
        <PendingLink href={href} pending="Opening…" className={button}>
          Resume
          <span aria-hidden>·</span>
          <span className="tnum" suppressHydrationWarning aria-label={`${running} so far`}>
            {running}
          </span>
        </PendingLink>
      ) : (
        <>
          <PendingLink href={href} pending="Starting…" className={button}>
            Start
          </PendingLink>
          <DifferentWorkout rows={switchRows} className="mt-1" />
        </>
      )}
    </>
  );
}
