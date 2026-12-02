import Link from "next/link";
import type { ReactNode } from "react";
import type { Athlete } from "@/lib/athlete/data";
import type { PlanOverview } from "@/lib/plan/overview";
import { BLOCK_WEEKS } from "@/lib/plan/generator";
import { PendingPlan } from "@/components/athlete/PendingPlan";
import { EmptyStart } from "@/components/athlete/EmptyStart";
import { TodayHero } from "@/components/athlete/TodayHero";
import { NoPlanCard } from "@/components/athlete/NoPlanCard";
import { todayEmptyState } from "@/lib/athlete/empty-state";
import { RefreshWhileEmpty } from "@/components/athlete/RefreshWhileEmpty";
import { SomethingElse } from "@/components/athlete/SomethingElse";
import { WeekNoteCard } from "@/components/plan/WeekNoteCard";
import { noteForWeek } from "@/lib/plan/week-notes";
import { planSchedule } from "@/lib/plan/schedule";
import { switchChoices } from "@/lib/plan/switch";
import type { SwitchRow } from "@/components/athlete/DifferentWorkout";
import { localDay } from "@/lib/athlete/sessions";

const label = "text-[13px] font-semibold uppercase tracking-[0.1em] text-ink-mute";

/**
 * The Today screen, from plain data (the page loads it; a preview can pass fakes).
 * One hero: the next session and Start. Under it, this week at a glance, and the
 * goal's card while a goal is running. Nothing competing.
 */
export function TodayScreen({
  athlete,
  plan,
  goal,
  report,
  nutrition,
  log,
  prompt,
  base = "",
  timeZone = "UTC",
  today = localDay(new Date(), timeZone),
}: {
  athlete: Pick<Athlete, "firstName" | "isDemo" | "isGuest" | "isCoach" | "selfServe" | "prefs">;
  plan: PlanOverview | null;
  /** The running goal's card (nothing when there isn't one). */
  goal: ReactNode;
  /** The latest progress report, for a week after a block ends (nothing otherwise). */
  report?: ReactNode;
  /** The Nutrition row (only passed while the NUTRITION flag is on). */
  nutrition?: ReactNode;
  /** The + Log pill (a sheet of what can be logged). Not shown in the demo. */
  log?: ReactNode;
  /** The "What did you do?" prompt box: below Start, above Log another workout. Not shown in the demo. */
  prompt?: ReactNode;
  /** Prefix for this screen's links ("/demo" keeps the demo inside /demo). */
  base?: string;
  /** The athlete's timezone and today's day in it ("yyyy-mm-dd"): a plan workout done today shows as done. */
  timeZone?: string;
  today?: string;
}) {
  // The day rule (lib/plan/schedule): up next and its week, and what was already done today, the same as the Plan calendar.
  const schedule = plan ? planSchedule(plan.workouts, today, timeZone) : null;
  const next = schedule?.next ?? null;
  const currentWeek = schedule?.currentWeek ?? 1;
  const doneToday = schedule?.doneToday ?? [];
  // A session started today and not finished (any workout, not only up next): the card is that workout, with Resume.
  const inProgress = schedule?.inProgress ?? null;
  const hero = inProgress ?? next;
  const heroState = inProgress ? "resume" : doneToday.length > 0 ? "upNext" : "start";
  // "Do a different workout": the plan's other workouts still to do, on the days the day rule draws them. Only where logging
  // is (the real Today, not the demo). Nothing moves: the one skipped stays up next.
  const switchRows: SwitchRow[] =
    plan && schedule && log
      ? switchChoices(plan.workouts, schedule).map((c) => ({
          id: c.id,
          week: c.week,
          dayLabel: `Day ${c.day}`,
          name: c.name,
          drawnDay: c.drawnDay,
          isUpNext: false,
          lighterWeek: c.deload,
          unfinished: c.unfinishedOn != null,
          href: `${base}/workouts/${c.id}`,
        }))
      : [];
  const empty = todayEmptyState({ hasPlan: !!plan, selfServe: athlete.selfServe, isCoach: athlete.isCoach, isGuest: athlete.isGuest });
  // The real Today (it has the + Log button) shows two doors: the plan workout, and "Something else". The demo keeps one.
  const doors = !!log && plan != null && next != null;
  const lighterWeek = plan != null && plan.lighterWeeks && hero != null && hero.week % BLOCK_WEEKS === 0;
  // This week, at a glance: the plan's workouts for the week, done or not. Shown once one is done (never a row of zeros).
  const week = plan ? plan.workouts.filter((w) => w.week === currentWeek && w.status !== "SKIPPED") : [];
  const done = week.filter((w) => w.status === "LOGGED").length;
  // The note pinned to this week of the plan, if the coach wrote one.
  const weekNote = plan ? noteForWeek(plan.weekNotes, currentWeek) : null;

  return (
    <div className="space-y-14 pt-4">
      {/* Today is the day: the name and Log, the running challenge, one line of where the plan stands, then the workout. */}
      <header className="rise -mb-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="min-w-0 truncate text-[40px] font-semibold leading-none tracking-[-0.035em] text-ink">{athlete.firstName}</h1>
          {log}
        </div>
        {/* The running challenge: one line, left-aligned (it streams in; nothing when there is none). */}
        {goal && <div className="mt-3 empty:hidden">{goal}</div>}
        {plan && next && (
          <p className="tnum mt-2 text-[14px] text-ink-mute" data-testid="plan-line">
            Week {currentWeek} of {plan.totalWeeks}
            {week.length > 0 ? ` · ${done}/${week.length} this week` : ""}
          </p>
        )}
      </header>

      {!plan && athlete.selfServe && <PendingPlan />}

      {plan && next && (
        <div className={doors || doneToday.length > 0 ? "space-y-5" : undefined}>
          {/* Today's plan workout is done: it shows as done, and the next one (drawn on tomorrow) is "Up next". */}
          {doneToday.map((w) => (
            <p key={w.id} className="rise flex items-center gap-2 text-[15px] text-ink-soft" data-testid="done-today">
              <span aria-hidden className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-signal text-[13px] font-bold text-dusk-button-text">✓</span>
              <span className="min-w-0 truncate">
                <span className="text-ink">{w.name}</span> · Done today
              </span>
            </p>
          ))}
          <section className={doors ? "rise rounded-2xl border border-line p-4" : "rise"}>
            {hero && (
              <TodayHero
                state={heroState}
                workout={{ id: hero.id, name: hero.name, week: hero.week, exerciseCount: hero.exercises.length, estMinutes: hero.estMinutes }}
                lighterWeek={lighterWeek}
                startedAt={inProgress?.startedAt ?? null}
                setsDone={inProgress ? (inProgress.setsDone ?? 0) : undefined}
                setsTotal={inProgress ? Math.max(inProgress.setsDone ?? 0, inProgress.exercises.reduce((n, e) => n + e.sets, 0)) : undefined}
                switchRows={switchRows}
                base={base}
                now={Date.now()}
              />
            )}
            {!doors && prompt && <div className="mt-3">{prompt}</div>}
            {!doors && (
              <Link href={`${base}/workouts/new`} className="press mt-1 flex min-h-11 w-full items-center justify-center text-[15px] text-ink-soft hover:text-ink sm:max-w-sm">
                Log another workout
              </Link>
            )}
          </section>
          {doors && <SomethingElse prompt={prompt} />}
          {weekNote && <WeekNoteCard note={weekNote} className="mt-4 sm:max-w-sm" />}
        </div>
      )}

      {plan && !next && (
        <section className="rise">
          <p className={label}>Plan</p>
          <h2 className="mt-3 text-[44px] font-semibold leading-none tracking-[-0.04em] text-ink">Complete.</h2>
          {athlete.selfServe && (
            <Link href={`${base}/plan/new`} className="press mt-8 flex h-14 w-full items-center justify-center rounded-2xl bg-dusk-button text-[15px] font-semibold text-dusk-button-text sm:max-w-sm">
              Build the next one
            </Link>
          )}
          <Link href={`${base}/workouts/new`} className="press mt-1 flex min-h-11 w-full items-center justify-center text-[15px] text-ink-soft hover:text-ink sm:max-w-sm">
            Log a workout
          </Link>
        </section>
      )}

      {/* No plan: logging is the action. A coach's athlete is waiting on a plan, so it is one line and the one
          button. Someone who builds their own (a self-made account, or a coach on their own training) gets
          the way to a plan as secondary text. */}
      {report}

      {empty === "coached" && (
        <>
          <EmptyStart />
          {/* Their coach may assign the plan any moment: it should appear without a reload. */}
          <RefreshWhileEmpty />
        </>
      )}
      {empty === "card" && <NoPlanCard prefs={athlete.prefs} />}
      {/* A guest keeps the plain fallback: the doors (reading a file costs money) are for accounts. */}
      {empty === "guest" && (
        <section className="rise">
          <Link href={`${base}/workouts/new`} className="press flex h-14 w-full items-center justify-center rounded-2xl bg-dusk-button text-[15px] font-semibold text-dusk-button-text hover:bg-dusk-button/90 sm:max-w-sm">
            Log a workout
          </Link>
          <Link href={`${base}/plan/new`} className="press mt-1 flex min-h-11 w-full items-center justify-center text-[15px] text-ink-soft hover:text-ink sm:max-w-sm">
            Choose a plan
          </Link>
        </section>
      )}

      {nutrition}

    </div>
  );
}
