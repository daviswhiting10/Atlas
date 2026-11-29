"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { Check, X } from "lucide-react";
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

const row = "press flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left text-[15px] font-medium";

/** One compact card at the top of every /demo page: five things to try, each a tap target of 44px or more. */
export function TryThis({ className }: { className?: string }) {
  const t = useTryThis();
  // "See the coach view" lands on the coach's own home, not on Today.
  const { pending, start, busy, dismissBusy } = useGuestSignIn({ next: "/dashboard" });
  const inGuest = useInGuestSession();
  if (!t || !t.ready || t.state.dismissed) return null;
  const { state } = t;
  const done = allDone(state);

  return (
    <section aria-label="Try this" className={cn("rounded-2xl border border-line bg-paper px-3 pb-2 pt-1", className)}>
      <div className="flex min-h-11 items-center justify-between pl-2">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-ink-mute">Try this</h2>
        <button type="button" onClick={t.dismiss} aria-label="Dismiss Try this" className="press flex h-11 w-11 items-center justify-center rounded-full text-ink-mute hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </div>
      {done ? (
        <p className="flex min-h-11 items-center gap-3 px-2 text-[15px] font-semibold text-signal">
          <Check aria-hidden className="h-4 w-4" strokeWidth={3} /> All done
        </p>
      ) : (
        <ul>
          {TRY_STEPS.map((s) => {
            const ticked = state.done.includes(s.id);
            const inner = (
              <>
                <span aria-hidden className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-full border", ticked ? "border-signal bg-signal text-night" : "border-line-strong")}>
                  {ticked && <Check className="h-3 w-3" strokeWidth={3.5} />}
                </span>
                <span className={cn(ticked && "text-ink-mute line-through")}>{s.label}</span>
                {ticked && <span className="sr-only"> (done)</span>}
              </>
            );
            return (
              <li key={s.id}>
                {s.href ? (
                  <Link href={s.href} className={cn(row, ticked ? "text-ink-mute" : "text-ink")}>
                    {inner}
                  </Link>
                ) : inGuest ? (
                  // A demo is already open in this browser: straight to the coach's home, no new workspace.
                  <Link href="/dashboard" onClick={() => t.tick("coach")} className={cn(row, ticked ? "text-ink-mute" : "text-ink")}>
                    {inner}
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled={pending != null}
                    onClick={() => {
                      t.tick("coach");
                      void start({ demo: true });
                    }}
                    className={cn(row, ticked ? "text-ink-mute" : "text-ink")}
                  >
                    {inner}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {/* Only while they are needed: both lock the page's scroll when mounted. */}
      {pending != null && <BuildingOverlay mode={pending} />}
      {busy != null && <DemoBusy input={busy} onRetry={start} onClose={dismissBusy} />}
    </section>
  );
}
