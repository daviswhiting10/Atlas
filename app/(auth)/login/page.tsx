"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { emailTypo } from "@/lib/email-typos";
import { Loader2 } from "lucide-react";
import { Logo } from "@/components/athlete/Logo";
import { GoogleButton, PasswordInput, signInWithPassword } from "@/components/athlete/account";
import { safeReturnPath } from "@/lib/oauth/policy";
import { useEscape } from "@/hooks/use-escape";
import { SheetLock } from "@/components/ui/sheet-lock";

// Three text sizes (40 serif headline, 16, 14) and two weights (400, 600). Fields and buttons are one radius step down from
// the old 16px. The outline is cream at 40%: 3.1:1 against the field and 3.8:1 against the page (the old white was far past it).
const outline = "border border-[rgba(230,226,219,0.4)]";
const field = `h-[52px] w-full rounded-xl ${outline} bg-dusk-raised px-4 text-[16px] text-ink outline-none transition-shadow placeholder:text-ink-mute focus:border-signal focus:shadow-[0_0_0_3px_rgba(124,199,189,0.28)]`;
const primary = "press flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-dusk-button text-[16px] font-semibold text-dusk-button-text hover:bg-dusk-button/85 disabled:opacity-60";
const label = "mb-1.5 block text-[14px] font-semibold text-ink";
const textBtn = "press inline-flex min-h-11 items-center text-[14px] text-ink-soft";
const underlined = "font-semibold text-ink underline underline-offset-4";

export default function LoginPage() {
  const [mode, setMode] = useState<"password" | "link">("password");
  const [trouble, setTrouble] = useState(false);
  const submitRef = useRef<HTMLButtonElement>(null);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Where to go once signed in: "/" (each account's own start), or a same-site path the visitor came from, such as an
  // AI app's consent screen (/login?callbackUrl=/oauth/authorize?…). Read after mount: the page is static.
  const [next, setNext] = useState("/");
  useEffect(() => setNext(safeReturnPath(new URLSearchParams(window.location.search).get("callbackUrl")) ?? "/"), []);

  async function signInPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Read what is in the fields now, not what the page last heard: a password manager can fill a field without an input
    // event. (The form has no native "Please fill out this field"; an empty field is said in our own words below.)
    const form = new FormData(e.currentTarget);
    const em = String(form.get("email") ?? email).trim();
    const pw = String(form.get("password") ?? "");
    if (em !== email) setEmail(em);
    if (!em || !pw) {
      setError(!em ? "Enter your email." : "Enter your password.");
      document.getElementById(!em ? "email" : "password")?.focus();
      return;
    }
    setLoading(true);
    setError(null);
    if (await signInWithPassword(em, pw)) {
      // The home page sends each account to its own start: Today for athletes, Inbox for coaches.
      window.location.assign(next);
      return;
    }
    setError("That email and password don't match an account. Check how your email is spelled. Forgot your password? Reset it below, or ask your coach for a new sign-in link.");
    setLoading(false);
  }

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const { signIn } = await import("next-auth/react");
    const res = await signIn("email", { email, redirect: false, callbackUrl: next });
    // Unknown addresses are refused server-side; say so rather than promise an email.
    if (res?.error === "LinkLimit") setError("That's a lot of sign-in emails. Please wait a little before asking again, or sign in with your password.");
    else if (res?.error) setError("We couldn't send a link to that address. Links are for existing accounts; to start fresh, see how it works below.");
    else setSent(true);
    setLoading(false);
  }

  // With the keyboard open the page is short: keep the Sign in button on screen with the field being typed in.
  useEffect(() => {
    const show = () => window.setTimeout(() => submitRef.current?.scrollIntoView({ block: "nearest" }), 120);
    const vv = window.visualViewport;
    const onFocus = (e: FocusEvent) => (e.target as HTMLElement | null)?.tagName === "INPUT" && show();
    document.addEventListener("focusin", onFocus);
    vv?.addEventListener("resize", show);
    return () => {
      document.removeEventListener("focusin", onFocus);
      vv?.removeEventListener("resize", show);
    };
  }, []);
  useEscape(trouble, () => setTrouble(false));

  return (
    <div className="w-full max-w-[400px] self-start px-6 pb-16 pt-14 sm:pt-24">
      <Link href="/" aria-label="Atlas home" className="inline-flex min-h-11 items-center" style={{ zoom: 1.5 }}>
        <Logo />
      </Link>

      {sent ? (
        <div className="rise mt-16">
          <h1 className="font-display text-[40px] leading-[1.05] tracking-[-0.01em] text-ink">Check your email</h1>
          <p className="mt-3 text-[16px] leading-relaxed text-ink-soft">
            A sign-in link is on its way to <strong className="font-semibold text-ink">{email}</strong>.
          </p>
          <button className={`${textBtn} mt-4`} onClick={() => setSent(false)}>
            <span className={underlined}>Use a different email</span>
          </button>
        </div>
      ) : (
        <div className="rise mt-16">
          <h1 className="font-display text-[40px] leading-[1.05] tracking-[-0.01em] text-ink">Pick up where you left off.</h1>
          <p className="mt-3 text-[16px] text-ink-soft">Progress is the product.</p>

          {mode === "password" ? (
            <form onSubmit={signInPassword} noValidate className="mt-8 space-y-4">
              <div>
                <label htmlFor="email" className={label}>Email</label>
                <input id="email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" maxLength={254} className={field} />
              </div>
              <div>
                <label htmlFor="password" className={label}>Password</label>
                <PasswordInput id="password" name="password" autoComplete="current-password" maxLength={200} className={field} />
              </div>
              {error && (
                <div role="alert" className="space-y-1">
                  <p className="text-[14px] leading-relaxed text-destructive">{error}</p>
                  {/* The usual cause: a slip in the address (".con"). One tap fixes it; then Sign in again. */}
                  {emailTypo(email) && (
                    <button type="button" onClick={() => { setEmail(emailTypo(email)!); setError(null); }} className={`${textBtn} text-ink`}>
                      <span className={underlined}>Did you mean {emailTypo(email)}?</span>
                    </button>
                  )}
                </div>
              )}
              <button ref={submitRef} type="submit" disabled={loading} className={primary}>
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Sign in"}
              </button>
              <GoogleButton callbackUrl={next} className={`rounded-xl ${outline} bg-transparent text-[16px] hover:border-[rgba(230,226,219,0.4)]`} />
            </form>
          ) : (
            <form onSubmit={sendLink} className="mt-8 space-y-4">
              <div>
                <label htmlFor="email" className={label}>Email</label>
                <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required autoComplete="email" maxLength={254} className={field} />
              </div>
              {error && (
                <p role="alert" className="text-[14px] leading-relaxed text-destructive">
                  {error}
                </p>
              )}
              <button ref={submitRef} type="submit" disabled={loading} className={primary}>
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Email me a sign-in link"}
              </button>
            </form>
          )}

          <div className="mt-5 flex flex-col items-start">
            {mode === "password" ? (
              <button type="button" onClick={() => setTrouble(true)} className={textBtn}>
                <span className={underlined}>Trouble signing in?</span>
              </button>
            ) : (
              <button type="button" onClick={() => { setMode("password"); setError(null); }} className={textBtn}>
                <span className={underlined}>Sign in with a password instead</span>
              </button>
            )}
            <p className="mt-1 text-[14px] text-ink-soft">
              New to Atlas?{" "}
              <Link href="/welcome" className={`${underlined} inline-flex min-h-11 items-center`}>
                See how it works
              </Link>
            </p>
          </div>
        </div>
      )}

      {trouble && (
        <div className="fade-in fixed inset-0 z-50 flex items-end justify-center bg-night/50 backdrop-blur-sm sm:items-center" onClick={() => setTrouble(false)}>
          <SheetLock />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Trouble signing in"
            onClick={(e) => e.stopPropagation()}
            className="sheet-up w-full max-w-sm rounded-t-[24px] border border-line bg-bone px-5 pt-5 sm:rounded-[20px]"
            style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)" }}
          >
            <h2 className="font-body text-[16px] font-semibold text-ink">Trouble signing in?</h2>
            <ul className="mt-2 divide-y divide-line border-y border-line">
              <li>
                <Link href="/forgot-password" className="press flex min-h-[64px] flex-col justify-center py-2.5">
                  <span className="text-[16px] font-semibold text-ink">Reset your password</span>
                  <span className="text-[14px] text-ink-mute">We email you a link to choose a new one.</span>
                </Link>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setMode("link");
                    setError(null);
                    setTrouble(false);
                  }}
                  className="press flex min-h-[64px] w-full flex-col items-start justify-center py-2.5 text-left"
                >
                  <span className="text-[16px] font-semibold text-ink">Email me a sign-in link</span>
                  <span className="text-[14px] text-ink-mute">For coaches and invited clients. No password needed.</span>
                </button>
              </li>
            </ul>
            <button type="button" onClick={() => setTrouble(false)} className="press mt-2 flex h-11 items-center text-[14px] font-semibold text-ink-soft">
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
