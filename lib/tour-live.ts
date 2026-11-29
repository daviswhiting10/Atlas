/** The data for the tour's live Progress screen, from the sample athlete (server side: the page passes it down as props). */
import { DEMO_CALENDAR, DEMO_PROGRESS } from "@/lib/demo/sample";
import { heatDays, type HeatDays } from "@/lib/history/year-grid";
import { strengthHeadline } from "@/lib/progress/strength-headline";
import type { SessionPoint } from "@/lib/plan/overload";

export type TourProgressData = {
  lift: string;
  series: SessionPoint[];
  pct: number;
  label: string;
  subtitle: string | null;
  sessions: number;
  byDay: HeatDays;
  today: string;
  summary: string;
};

export function tourProgressData(): TourProgressData {
  const bench = DEMO_PROGRESS.exercises.find((e) => e.name === "Bench Press")!;
  const h = strengthHeadline(bench.series, "e1rm", { loaded: true })!;
  if (DEMO_CALENDAR.kind !== "grid") throw new Error("the sample calendar is a grid");
  return { lift: bench.name, series: bench.series, pct: h.pct ?? 0, label: h.label, subtitle: h.subtitle, sessions: DEMO_PROGRESS.totals.sessions, byDay: heatDays(DEMO_CALENDAR.byDay), today: DEMO_CALENDAR.today, summary: DEMO_CALENDAR.summary };
}
