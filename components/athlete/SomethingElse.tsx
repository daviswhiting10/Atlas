"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Activity, Bike, Dumbbell, Footprints } from "lucide-react";
import { QuickCardioSheet, type QuickKind } from "@/components/athlete/QuickCardioSheet";

const chip = "press flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border border-line-strong text-[15px] font-semibold text-ink";

/**
 * Today's second door, next to the plan workout: "Something else". Walk, Run and Bike open the cardio sheet already on that type
 * (minutes chip, Save: three taps in all); Lift goes to the logger. The "What did you do?" box (when the account has one) sits under them.
 */
export function SomethingElse({ prompt }: { /** The prompt box, when the account has one (not guests). */ prompt?: ReactNode }) {
  const [kind, setKind] = useState<QuickKind | null>(null);
  const cardio = (k: QuickKind, label: string, Icon: typeof Footprints) => (
    <button key={k} type="button" onClick={() => setKind(k)} className={chip}>
      <Icon className="h-4 w-4 shrink-0" /> {label}
    </button>
  );
  return (
    <section className="rise rounded-2xl border border-line p-4">
      <p className="text-[13px] font-semibold uppercase tracking-[0.1em] text-ink-mute">Something else</p>
      <h2 className="mt-3 text-[40px] font-semibold leading-none tracking-[-0.04em] text-ink">Log it</h2>
      <div className="mt-4 flex gap-2">
        {cardio("WALK", "Walk", Footprints)}
        {cardio("RUN", "Run", Activity)}
        {cardio("BIKE", "Bike", Bike)}
        <Link href="/workouts/new" className={chip}>
          <Dumbbell className="h-4 w-4 shrink-0" /> Lift
        </Link>
      </div>
      {prompt && <div className="mt-3">{prompt}</div>}
      <QuickCardioSheet open={kind != null} initial={kind ?? undefined} onClose={() => setKind(null)} />
    </section>
  );
}
