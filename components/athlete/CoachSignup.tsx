"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { createCoachAccount } from "@/lib/actions/account";
import { Problem } from "@/components/auth/problem";
import { BuildingOverlay, browserZone } from "./guest";
import { CredentialFields, inputClass, signInWithPassword } from "./account";

/** "I coach people": a first name, an email and a password, then the dashboard with a sample client. */
export function CoachSignup() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [weak, setWeak] = useState(false);

  async function signUp(allowWeak = false) {
    setError(null);
    setWeak(false);
    setCreating(true);
    const res = await createCoachAccount({ name, email, password, allowWeak, timeZone: browserZone() }).catch(() => ({ ok: false as const, error: "Couldn't create your account. Please try again." }));
    if (!res.ok) {
      setError(res.error);
      setWeak("weak" in res && res.weak === true);
      setCreating(false);
      return;
    }
    // The account exists; if signing in fails here, the sign-in page is the only step left.
    window.location.assign((await signInWithPassword(email, password)) ? "/dashboard" : "/login");
  }

  return (
    <div className="mx-auto max-w-md">
      <h1 className="font-display text-[34px] leading-[1.1] text-ink sm:text-[40px]">Coach on Atlas</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void signUp();
        }}
        className="mt-7 space-y-3"
      >
        <label className="block">
          <span className="sr-only">First name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="First name" required maxLength={40} autoComplete="given-name" className={inputClass} />
        </label>
        <CredentialFields email={email} password={password} onEmail={setEmail} onPassword={(v) => { setPassword(v); setWeak(false); }} newPassword />
        <Problem text={error} weak={weak} onUseAnyway={() => void signUp(true)} busy={creating} />
        <button
          type="submit"
          disabled={creating}
          className="press flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-dusk-button px-6 text-[15px] font-semibold text-dusk-button-text hover:bg-dusk-button/85 disabled:opacity-60"
        >
          {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create coach account"}
        </button>
      </form>
      <p className="mt-4 text-center text-[13px] text-ink-mute">
        Training yourself?{" "}
        <Link href="/start" className="font-semibold text-signal underline-offset-4 hover:underline">
          Build your plan
        </Link>
      </p>
      <BuildingOverlay mode={creating ? "coach" : null} />
    </div>
  );
}
