"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { canMakeCoachLinks, makeCoachSignInLink, type CoachLinkResult } from "@/lib/actions/coach-link";
import { inputClass } from "@/components/athlete/account";
import { cn } from "@/lib/utils";

/** Settings, for the owner only: a coach account's one-time sign-in link, to send them yourself. Nothing for anyone else. */
export function CoachLink({ className }: { className?: string }) {
  const [allowed, setAllowed] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CoachLinkResult | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    canMakeCoachLinks().then(setAllowed, () => setAllowed(false));
  }, []);
  if (!allowed) return null;

  async function make(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setCopied(false);
    setResult(await makeCoachSignInLink({ email }).catch(() => ({ ok: false as const, error: "That didn't go through. Try again." })));
    setBusy(false);
  }

  return (
    <section className={className}>
      <p className="eyebrow">Coach sign-in link</p>
      <div className="rule mt-3 pt-4">
        <p className="text-[14px] leading-relaxed text-ink-soft">For a coach account you made that has no password yet. The link works once, for 7 days: they tap it, set a password, and land on their dashboard. Making a new one replaces the old.</p>
        <form onSubmit={make} className="mt-3 flex flex-col gap-2 sm:flex-row">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Coach&apos;s email</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="coach@example.com" autoComplete="off" className={cn(inputClass, "w-full")} />
          </label>
          <button type="submit" disabled={busy || !email.trim()} className="press flex h-12 items-center justify-center gap-2 rounded-2xl bg-dusk-button px-5 text-[15px] font-semibold text-dusk-button-text hover:bg-dusk-button/85 disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Make link
          </button>
        </form>
        {result && !result.ok && <p role="alert" className="mt-2 text-[13px] text-destructive">{result.error}</p>}
        {result?.ok && (
          <div className="mt-3 space-y-2">
            <p className="text-[14px] text-ink">Sign-in link for {result.name}, valid {result.expiresInDays} days:</p>
            <p className="break-all rounded-lg border border-line bg-dusk-raised px-3 py-2 font-mono text-[13px] text-ink" data-testid="coach-link">{result.link}</p>
            <button type="button" onClick={() => navigator.clipboard.writeText(result.link).then(() => setCopied(true), () => setCopied(false))} className="press flex h-11 items-center justify-center rounded-2xl border border-line px-5 text-[15px] font-semibold text-ink-soft">
              <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
