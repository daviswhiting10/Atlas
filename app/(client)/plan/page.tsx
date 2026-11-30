import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Plus } from "lucide-react";
import { cookies } from "next/headers";
import { TZ_COOKIE, getAthlete, getPlanOverview } from "@/lib/athlete/data";
import { localDay, safeTimeZone } from "@/lib/athlete/sessions";
import { listReports } from "@/lib/report/load";
import { ReportLink } from "@/components/report/ReportLink";
import {
  planAddExercise,
  planAddWorkout,
  planRemoveExercise,
  planRemoveWorkout,
  planSetNote,
  planSetTargets,
  planSetWorkoutNote,
  planSwapExercise,
  setWorkoutSkipped,
} from "@/lib/actions/athlete";
import { isCoached } from "@/lib/athlete/coached";
import { RefreshWhileEmpty } from "@/components/athlete/RefreshWhileEmpty";
import { PlanView, type PlanActions } from "@/components/athlete/PlanView";
import { PlanWeek } from "@/components/athlete/PlanWeek";
import { changeMySessionDate, deleteMySession, offPlanSessionsBetween, reassignMySession, sessionSummary } from "@/lib/actions/athlete";
import { WeekNotesList } from "@/components/plan/WeekNoteCard";
import { upNextView } from "@/lib/plan/up-next";
import { firstOffPlanDay, loadOffPlanSessions } from "@/lib/plan/off-plan-load";
import { addDays, mondayOf } from "@/lib/plan/week-grid";

export const metadata: Metadata = { title: "Plan" };

/** The athlete's own edits. The coach's editor passes the same shape, scoped to a client. */
const ACTIONS: PlanActions = {
  addWorkout: planAddWorkout,
  removeWorkout: planRemoveWorkout,
  addExercise: planAddExercise,
  removeExercise: planRemoveExercise,
  swapExercise: planSwapExercise,
  setTargets: planSetTargets,
  setWorkoutNote: planSetWorkoutNote,
  setPlanNote: planSetNote,
  setSkipped: setWorkoutSkipped,
};

/**
 * The Plan tab (option B): up next first, with its exercises and Start, then the rest of the week,
 * "All N weeks". New plan and Edit plan are the two buttons at the bottom (the header's ⋯ has neither; changing goals is making a new plan). The newest progress report is a row under the plan; the older ones are on All weeks.
 * ?view=all shows every week; ?view=edit the same with editing (not for a coached athlete).
 */
export default async function PlanPage({ searchParams }: { searchParams?: { view?: string } }) {
  // Finished blocks with a report, newest first: a row each, under the plan. Loaded alongside the plan.
  const timeZone = safeTimeZone(cookies().get(TZ_COOKIE)?.value);
  const [athlete, plan, reports] = await Promise.all([
    getAthlete(),
    getPlanOverview(),
    getAthlete().then((a) => listReports(a.clientId, a.workspaceId, timeZone)),
  ]);
  const rowsOf = (list: typeof reports, top = "mt-10") =>
    list.length > 0 && (
      <div className={`${top} max-w-3xl space-y-2`}>
        {list.map((r) => (
          <ReportLink key={`${r.assignmentId}-${r.block}`} entry={r} />
        ))}
      </div>
    );
  // With no plan, every report. On the Plan tab only the newest (one more thing to tap otherwise); the older ones are on All weeks.
  const reportRows = rowsOf(reports);
  const newestReport = rowsOf(reports.slice(0, 1));

  if (!plan) {
    return (
      <div className="surface rise p-8">
        <h1 className="text-3xl text-ink">No plan yet</h1>
        {isCoached(athlete) && <RefreshWhileEmpty />}
        {athlete.selfServe ? (
          <>
            <p className="mt-2 max-w-sm text-[15px] text-ink-soft">Tell Atlas your goal and it lays out your next 12 weeks.</p>
            <Link href="/plan/new" className="press mt-6 inline-flex h-12 items-center gap-2 rounded-xl bg-dusk-button px-6 text-[15px] font-semibold text-dusk-button-text hover:bg-dusk-button/85">
              Build my plan <ArrowRight className="h-4 w-4" />
            </Link>
          </>
        ) : (
          <p className="mt-2 max-w-sm text-[15px] text-ink-soft">Your coach hasn&apos;t assigned a program yet. It will show up here as soon as they do.</p>
        )}
        {reportRows}
      </div>
    );
  }

  const locked = isCoached(athlete);
  const view = searchParams?.view === "all" ? "all" : searchParams?.view === "edit" && !locked ? "edit" : null;

  if (view) {
    return (
      <div>
        <Link href="/plan" className="press -ml-2 mb-3 inline-flex min-h-11 items-center gap-1.5 px-2 text-[15px] font-medium text-ink-soft">
          <ArrowLeft className="h-4 w-4" /> Plan
        </Link>
        <h1 className="rise mb-6 text-[28px] leading-[1.1] text-ink">{view === "edit" ? "Edit plan" : `All ${plan.totalWeeks} weeks`}</h1>
        <div className="max-w-3xl">
          <PlanView plan={plan} actions={ACTIONS} workoutBase="/workouts" locked={view === "all" || locked} />
        </div>
        {view === "all" && rowsOf(reports.slice(1))}
      </div>
    );
  }

  // Three weeks around this one (not every session): the calendar fetches the rest as Prev and Next reach it.
  const who = { clientId: athlete.clientId, workspaceId: athlete.workspaceId, timeZone };
  const offPlanFrom = addDays(mondayOf(localDay(new Date(), timeZone)), -7);
  const [offPlan, firstOffPlan] = await Promise.all([loadOffPlanSessions({ ...who, from: offPlanFrom, to: addDays(offPlanFrom, 21) }), firstOffPlanDay(who)]);
  const upNext = upNextView(plan);
  return (
    <div>
      <div className="rise mb-5">
        <p className="eyebrow">{upNext.eyebrow}</p>
        <h1 className="mt-1.5 text-[30px] leading-[1.1] text-ink sm:text-[38px]">{plan.name}</h1>
      </div>
      <PlanWeek offPlan={offPlan} offPlanFrom={offPlanFrom} firstOffPlan={firstOffPlan} loadOffPlan={offPlanSessionsBetween} plan={plan} today={localDay(new Date(), timeZone)} timeZone={timeZone} totalWeeks={plan.totalWeeks} summary={sessionSummary} deleteSession={deleteMySession} changeDate={changeMySessionDate} reassign={reassignMySession} />
      {plan.weekNotes.length > 0 && (
        <div className="mt-6 max-w-3xl">
          <WeekNotesList notes={plan.weekNotes} currentWeek={plan.currentWeek} />
        </div>
      )}
      {newestReport}
      {/* Making a new plan (which is also how goals change) is the main door at the bottom; editing this one is beside it. */}
      <div className="mt-10 flex max-w-3xl flex-col gap-2">
        {athlete.selfServe && (
          <Link href="/plan/new" className="press flex h-[52px] items-center justify-center gap-2 rounded-2xl bg-dusk-button text-[16px] font-semibold text-dusk-button-text hover:bg-dusk-button/85">
            <Plus className="h-4 w-4" /> New plan
          </Link>
        )}
        {!locked && (
          <Link href="/plan?view=edit" className="press flex h-[52px] items-center justify-center rounded-2xl border border-line-strong text-[16px] font-semibold text-ink hover:bg-ink/5">
            Edit plan
          </Link>
        )}
      </div>
    </div>
  );
}
