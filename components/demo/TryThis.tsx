"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { BuildingOverlay, DemoBusy, useGuestSignIn, useInGuestSession } from "@/components/athlete/guest";
import { demoStore } from "@/lib/demo/store";
import { EMPTY, TRY_STEPS, allDone, arrivalTick, load, reset, save, tick, type TryId, type TryState } from "@/lib/demo/try-this";
import { cn } from "@/lib/utils";

type Ctx = { state: TryState; ready: boolean; tick: (id: TryId) => void; dismiss: () => void };
const TryContext = createContext<Ctx | null>(null);
export const useTryThis = () => useContext(TryContext);

/**
 * The state of "Try this", held in DemoShell (so it survives moving between /demo pages): ticks from what happens in the demo
 * (a set logged, a workout finished, Progress or Plan opened, the coach line tapped), the dismissal, and the visit's
 * sessionStorage copy. A reset of the demo clears the ticks.
 */
export function TryThisProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [state, setState] = useState<TryState>(EMPTY);
  const [ready, setReady] = useState(false);

  // Read the visit's copy once the page is here (the server renders none, so nothing differs on hydrate).
  useEffect(() => {
    try {
      setState(load(window.sessionStorage));
    } catch {
      /* storage blocked: start empty */
    }
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      save(window.sessionStorage, state);
    } catch {
      /* ignore */
    }
  }, [ready, state]);

  const add = useCallback((id: TryId) => setState((s) => tick(s, id)), []);
  useEffect(
    () =>
      demoStore.subscribeActivity((a) => {
        if (a === "set") add("set");
        else if (a === "finish") add("finish");
        else setState((s) => reset(s));
      }),
    [add]
  );
  useEffect(() => {
    const id = arrivalTick(pathname);
    if (id) add(id);
  }, [pathname, add]);

  const value = useMemo<Ctx>(() => ({ state, ready, tick: add, dismiss: () => setState((s) => ({ ...s, dismissed: true })) }), [state, ready, add]);
  return <TryContext.Provider value={value}>{children}</TryContext.Provider>;
}

/**
 * One slim line above the page: "Try this · Log a set", "1 of 5" at the right, and a close X. It shows the first step not
 * done yet and moves to the next as each is done. The same size and weight as the "Week 20 of 24" line under the name.
 */
export function TryThis({ className }: { className?: string }) {
  const t = useTryThis();
  // "See the coach view" lands on the coach's own home, not on Today.
  const { pending, start, busy, dismissBusy } = useGuestSignIn({ next: "/dashboard" });
  const inGuest = useInGuestSession();
  if (!t || !t.ready || t.state.dismissed) return null;
  const { state } = t;
  const done = allDone(state);
  const at = TRY_STEPS.findIndex((s) => !state.done.includes(s.id));
  const step = done ? null : TRY_STEPS[at];
  const act = "press -my-px inline-flex min-h-11 items-center text-ink hover:underline underline-offset-4";

  return (
    <section aria-label="Try this" className={cn("tnum flex min-h-11 items-center gap-2 text-[14px] text-ink-mute", className)}>
      <p className="min-w-0 flex-1 truncate">
        Try this ·{" "}
        {step === null ? (
          <span className="text-ink">All done</span>
        ) : step.href ? (
          <Link href={step.href} className={act}>
            {step.label}
          </Link>
        ) : inGuest ? (
          // A demo is already open in this browser: straight to the coach's home, no new workspace.
          <Link href="/dashboard" onClick={() => t.tick("coach")} className={act}>
            {step.label}
          </Link>
        ) : (
          <button
            type="button"
            disabled={pending != null}
            onClick={() => {
              t.tick("coach");
              void start({ demo: true });
            }}
            className={act}
          >
            {step.label}
          </button>
        )}
      </p>
      <span aria-label={`Step ${step ? at + 1 : TRY_STEPS.length} of ${TRY_STEPS.length}`}>{step ? at + 1 : TRY_STEPS.length} of {TRY_STEPS.length}</span>
      <button type="button" onClick={t.dismiss} aria-label="Dismiss Try this" className="press -mr-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-mute hover:text-ink">
        <X className="h-4 w-4" />
      </button>
      {/* Only while they are needed: both lock the page's scroll when mounted. */}
      {pending != null && <BuildingOverlay mode={pending} />}
      {busy != null && <DemoBusy input={busy} onRetry={start} onClose={dismissBusy} />}
    </section>
  );
}
