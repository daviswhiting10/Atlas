import { AppNav } from "@/components/athlete/AppNav";
import { Suspense } from "react";
import { getAthlete } from "@/lib/athlete/data";
import { SaveTimeZoneIfEmpty } from "@/components/time-zone/SaveTimeZoneIfEmpty";

export default async function AthleteLayout({ children }: { children: React.ReactNode }) {
  const athlete = await getAthlete();
  return (
    <div className="app-ui min-h-screen bg-bone">
      <AppNav isDemo={athlete.isDemo} isCoach={athlete.isCoach} hasProgress={athlete.hasHistory} restartPlan={athlete.selfServe && !athlete.isDemo && !athlete.isGuest} canPassword={!athlete.isGuest && !athlete.isDemo && !athlete.isCoach} canConnect={!athlete.isGuest && !athlete.isDemo} isGuest={athlete.isGuest && !athlete.isDemo} />
      <main className="mx-auto max-w-5xl px-4 pb-[calc(5.5rem_+_env(safe-area-inset-bottom,0px))] pt-5 sm:px-8 md:pb-16 md:pt-9">{children}</main>
      {!athlete.isDemo && <Suspense fallback={null}><SaveTimeZoneIfEmpty userId={athlete.userId} /></Suspense>}
    </div>
  );
}
