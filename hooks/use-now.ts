"use client";

import { useEffect, useState } from "react";

/**
 * The current time in ms, refreshed every second while `active` and the moment the app comes back (the page becomes
 * visible, gets focus, is restored from the back/forward cache, or the phone comes back online). It holds the clock's
 * value, not a count of ticks: a phone that was locked for twenty minutes shows twenty more minutes on the first look.
 * `initial` is what the server drew, so the first paint matches.
 */
export function useNow(active: boolean, initial?: number): number {
  const [now, setNow] = useState(() => initial ?? Date.now());
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = window.setInterval(tick, 1000);
    const onVisible = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tick);
    window.addEventListener("pageshow", tick);
    window.addEventListener("online", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", tick);
      window.removeEventListener("pageshow", tick);
      window.removeEventListener("online", tick);
    };
  }, [active]);
  return now;
}
