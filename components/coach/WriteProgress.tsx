"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { writeSteps } from "@/lib/plan/write-progress";

/** The steps shown while a plan is written, driven by the clock (start time), not a tick count. */
export function WriteProgress({ className }: { className?: string }) {
  const startedAt = useRef(Date.now());
  const [sec, setSec] = useState(0);
  useEffect(() => {
    startedAt.current = Date.now();
    const id = window.setInterval(() => setSec(Math.floor((Date.now() - startedAt.current) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);
  const { steps, note } = writeSteps(sec);
  return (
    <div className={className} aria-live="polite">
      <ol className="space-y-1 text-[14px]">
        {steps.map((s) => (
          <li key={s.label} className={s.state === "next" ? "flex items-center gap-2 text-ink-mute" : "flex items-center gap-2 text-ink"}>
            {s.state === "done" ? <Check aria-hidden className="h-4 w-4 text-signal" /> : s.state === "now" ? <Loader2 aria-hidden className="h-4 w-4 animate-spin text-signal" /> : <span aria-hidden className="h-4 w-4 rounded-full border border-line" />}
            {s.label}
          </li>
        ))}
      </ol>
      {note && <p className="mt-1.5 text-[14px] text-ink-mute">{note}</p>}
    </div>
  );
}
