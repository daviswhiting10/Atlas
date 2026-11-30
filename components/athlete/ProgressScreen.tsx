import type { Athlete, ProgressData } from "@/lib/athlete/data";
import { ProgressView } from "@/components/athlete/ProgressView";
import { exerciseSeries, sessionSummary } from "@/lib/actions/athlete";
import { liteProgress } from "@/lib/progress/lite";
import { EmptyStart } from "@/components/athlete/EmptyStart";
import { HistoryCalendar } from "@/components/athlete/HistoryCalendar";
import type { HistoryCalendar as Calendar } from "@/lib/history/calendar";
import { historyView } from "@/lib/history/view";
import { BodyWeightSection } from "@/components/athlete/BodyWeightSection";
import type { BodyWeightPoint } from "@/lib/athlete/body-weight";

/** The Progress screen, from plain data: only progress (Strength, History, body weight). Records and Programs are on You. */
export function ProgressScreen({
  athlete,
  data,
  calendar,
  bodyWeight = [],
  summary = sessionSummary,
  deleteSession,
  changeDate,
  reassign,
  loadWeeks,
  loadDay,
}: {
  athlete: Pick<Athlete, "metric" | "hasHistory">;
  data: ProgressData;
  calendar: Calendar;
  /** Body weight, one point a day (the Me ⋯ menu's "Add body weight"). */
  bodyWeight?: BodyWeightPoint[];
  /** What a tapped day in History shows (the demo passes its own: it never calls the server). */
  summary?: typeof sessionSummary;
  /** A tapped session in History can be deleted, and moved to another day of the plan (not in the demo). */
  deleteSession?: React.ComponentProps<typeof HistoryCalendar>["deleteSession"];
  changeDate?: React.ComponentProps<typeof HistoryCalendar>["changeDate"];
  reassign?: React.ComponentProps<typeof HistoryCalendar>["reassign"];
  loadWeeks?: React.ComponentProps<typeof HistoryCalendar>["loadWeeks"];
  loadDay?: React.ComponentProps<typeof HistoryCalendar>["loadDay"];
}) {
  // Never blank: with nothing finished yet there is the one line and the one action.
  if (!athlete.hasHistory && calendar.kind === "empty" && data.totals.sessions === 0 && bodyWeight.length === 0) return <div className="pt-4"><EmptyStart /></div>;
  // The browser gets names and counts plus the overall line; a lift's own history is fetched when it is picked.
  const lite = liteProgress(data);
  return (
    <div className="pt-4">
      <ProgressView data={lite.data} overall={lite.overall} loadSeries={exerciseSeries} goalMetric={athlete.metric} records={false} session={{ load: summary, hrefPrefix: "/workouts/", by: "workoutId" }} history={<HistoryCalendar calendar={historyView(calendar)} summary={summary} deleteSession={deleteSession} changeDate={changeDate} reassign={reassign} loadWeeks={loadWeeks} loadDay={loadDay} />} />
      <BodyWeightSection points={bodyWeight} />
    </div>
  );
}
