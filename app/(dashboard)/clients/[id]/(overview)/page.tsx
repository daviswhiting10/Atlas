import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { loadClientProgress } from "@/lib/coach/progress";
import { getClient } from "@/lib/db/clients";
import { clientSessionSummary } from "@/lib/actions/workout-logger";
import { ProgressView } from "@/components/athlete/ProgressView";
import { HistoryCalendar } from "@/components/athlete/HistoryCalendar";
import { historyView } from "@/lib/history/view";
import { cookies } from "next/headers";
import { safeTimeZone } from "@/lib/athlete/sessions";
import { TZ_COOKIE } from "@/lib/athlete/data";
import { loadCalendar } from "@/lib/history/load";
import { hasProgressToShow, newestIsLighter } from "@/lib/progress/overall";
import { listReports } from "@/lib/report/load";
import { ReportLink } from "@/components/report/ReportLink";
import { prisma } from "@/lib/db/client";
import { WeekView } from "@/components/coach/WeekView";
import { loadWeek } from "@/lib/coach/week-data";
import { mainLifts } from "@/lib/coach/week";
import { LatestSession } from "@/components/coach/LatestSession";
import { loadLatestSession } from "@/lib/coach/latest-session";
import { sessionPrs } from "@/lib/coach/review";
import { loginStatus } from "@/lib/coach/login-status";
import { ClientGlance } from "@/components/coach/ClientGlance";
import { glanceStats, lastDays } from "@/lib/coach/glance";
import { overallProgress } from "@/lib/progress/overall";
import { ClientDetail } from "../ClientDetail";
import { draftPromptFor } from "@/lib/plan/client-facts";
import { isGuestEmail } from "@/lib/guest-rules";

// "Describe it", "Write one for me" and Regenerate call the AI here (lib/actions/coach-plan): 15-50 s, as plan-from-sheet.
export const maxDuration = 120;


export const metadata: Metadata = { title: "Client" };

export default async function ClientPage({ params }: { params: { id: string } }) {
  const session = await auth();
  const workspaceId = session?.user?.workspaceId;
  if (!workspaceId) redirect("/login");

  // The client's details load with the charts, on the server: the page no longer waits for a second fetch from the browser.
  // The calendar's read is scoped to this workspace too, and isn't shown unless the client is found.
  const timeZone = safeTimeZone(cookies().get(TZ_COOKIE)?.value);
  const [progress, details, calendar, reports, latest, week, draftPrompt] = await Promise.all([
    loadClientProgress(params.id, workspaceId),
    getClient(params.id, workspaceId),
    loadCalendar({ clientId: params.id, workspaceId, timeZone, viewer: { kind: "coach", clientId: params.id } }),
    // The latest finished block with a report, as one row under "Log session".
    listReports(params.id, workspaceId, timeZone),
    // The latest finished plan session, judged against what was prescribed, one tap from the roster.
    loadLatestSession({ clientId: params.id, workspaceId, timeZone }),
    // This plan week: workouts done of planned, and the lifts the plan leads with.
    loadWeek({ clientId: params.id, workspaceId }),
    // The goal and the latest intake note: where "Describe it" starts.
    draftPromptFor({ id: params.id, workspaceId }),
  ]);
  if (!progress || !details) notFound();
  // Where the client is with the app: invited, opened, password set (worked out from their login; nothing stored).
  const login = await prisma.user.findFirst({ where: { id: details.userId ?? "-", workspaceId }, select: { emailVerified: true, passwordHash: true } });
  const access = loginStatus({ hasEmail: !!details.email }, login ? { emailVerified: login.emailVerified, hasPassword: login.passwordHash != null } : null);
  const { data, metric } = progress;

  // The first glance: the last 30 days, and a few numbers (this week, sessions, strength).
  const change = hasProgressToShow(data) ? overallProgress(data.exercises).change : null;
  const glance =
    calendar.kind === "grid" ? (
      <ClientGlance days={lastDays(calendar.byDay, calendar.today)} stats={glanceStats({ week: week ? { done: week.done, planned: week.planned } : null, sessions: calendar.sessions, change })} />
    ) : null;

  return (
    <ClientDetail
      glance={glance}
      draftPrompt={draftPrompt}
      canWrite={!isGuestEmail(session?.user?.email ?? "")}
      // The same JSON /api/clients/[id] sends (dates as strings).
      initial={JSON.parse(JSON.stringify(details))}
      // Nothing to chart yet (a thin history): no Progress tab; the page opens on Sessions.
      week={week || hasProgressToShow(data) ? <WeekView week={week} lifts={week ? mainLifts(data.exercises, week.mainIds) : []} /> : null}
      progress={
        hasProgressToShow(data) ? (
          <>
            {/* The line leaves lighter weeks out, so it can end before their latest session: say so. */}
            {newestIsLighter(data.exercises) && <p className="mb-4 text-[13px] text-ink-mute">Lighter week: its sessions aren&apos;t in the line.</p>}
            <ProgressView data={data} goalMetric={metric} session={{ load: clientSessionSummary, hrefPrefix: `/clients/${params.id}/sessions/`, by: "logId" }} history={calendar.kind === "grid" ? <HistoryCalendar calendar={historyView(calendar)} /> : undefined} />
          </>
        ) : null
      }
      // Under three sessions the list below already shows them all: no "Day one" on top of it.
      history={null}
      access={access}
      latest={latest ? <LatestSession clientId={params.id} session={latest} prs={sessionPrs(data.exercises, latest.day)} /> : null}
      report={reports[0] ? <ReportLink entry={reports[0]} className="sm:max-w-sm" /> : null}
    />
  );
}
