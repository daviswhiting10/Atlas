"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Check, Clock, Dumbbell, Flame, HeartPulse, Home, Loader2, PersonStanding, Repeat, Sparkles, Warehouse } from "lucide-react";
import { GOAL_PICKS, applyPick, isPicked, type GoalPick } from "@/lib/plan/goal-picks";
import { DAYS_PER_WEEK, EQUIPMENT, EXPERIENCE, GOAL_TEXT_MAX, generatePlan, type Experience, type Prefs } from "@/lib/plan/generator";
import { interpretGoal } from "@/lib/plan/goal";
import { isCustomGoal } from "@/lib/plan/custom-goal";
import { dayMinutes } from "@/lib/plan/fit";
import { durationRange } from "@/lib/sessions/duration";
import type { Equipment } from "@/lib/plan/catalog";
import { rebuildPlan } from "@/lib/actions/athlete";
import { createAccount } from "@/lib/actions/account";
import { Problem } from "@/components/auth/problem";
import { BuildingOverlay, browserZone, useGuestSignIn } from "./guest";
import { CredentialFields, GoogleButton, PENDING_PLAN_KEY, inputClass, signInWithPassword } from "./account";
import { cn } from "@/lib/utils";
import { ExerciseName } from "@/components/ExerciseName";
import { AthleteImport } from "./AthleteImport";

const PICK_ICONS: Record<GoalPick["key"], typeof Dumbbell> = { muscle: Dumbbell, fat_loss: Flame, maintenance: Repeat, pain_free: HeartPulse };
const EQUIPMENT_ICONS: Record<Equipment, typeof Dumbbell> = { gym: Warehouse, dumbbells: Home, bodyweight: PersonStanding };

function Choice({
  selected,
  onClick,
  title,
  blurb,
  icon: Icon,
}: {
  selected: boolean;
  onClick: () => void;
  title: string;
  blurb?: string;
  icon?: typeof Dumbbell;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "press flex w-full items-center gap-4 rounded-2xl border bg-paper p-4 text-left",
        selected ? "border-signal" : "border-line hover:border-ink/20"
      )}
    >
      {Icon && (
        <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors", selected ? "bg-signal text-bone" : "bg-ink/5 text-ink-soft")}>
          <Icon className="h-5 w-5" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-ink">{title}</span>
        {blurb && <span className="mt-0.5 block text-[13px] leading-snug text-ink-mute">{blurb}</span>}
      </span>
      <span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors", selected ? "border-signal bg-signal text-bone" : "border-line")}>
        {selected && <Check className="h-3 w-3" strokeWidth={3.5} />}
      </span>
    </button>
  );
}

function Pill({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "press tnum h-12 flex-1 rounded-xl border text-[15px] font-semibold",
        selected ? "border-signal bg-signal text-bone" : "border-line bg-paper text-ink hover:border-ink/20"
      )}
    >
      {children}
    </button>
  );
}

export function PlanPreview({ prefs, className, fromWords = false }: { prefs: Prefs; className?: string; fromWords?: boolean }) {
  const plan = useMemo(() => generatePlan(prefs), [prefs]);
  // A goal the built-in goals don't cover is written from the words when the account is made: no preview of a plan it won't be.
  if (fromWords) {
    return (
      <div className={cn("surface p-5 sm:p-6", className)}>
        <p className="eyebrow flex items-center gap-1.5">
          <Sparkles className="h-3 w-3 text-signal" /> Your plan
        </p>
        <h3 className="mt-1.5 font-display text-[26px] leading-tight text-ink">Written from your words</h3>
      </div>
    );
  }
  return (
    <div className={cn("surface p-5 sm:p-6", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow flex items-center gap-1.5">
            <Sparkles className="h-3 w-3 text-signal" /> Your plan, live
          </p>
          <h3 className="mt-1.5 font-display text-[26px] leading-tight text-ink">{plan.name}</h3>
        </div>
        <span className="tnum flex shrink-0 items-center gap-1 rounded-full bg-ink/5 px-2.5 py-1 text-xs font-medium text-ink-soft">
          <Clock className="h-3 w-3" /> ~{plan.estMinutes} min
        </span>
      </div>

      <div className="mt-4 flex gap-1.5">
        {plan.blocks.map((b, i) => (
          <div key={b.name} className="flex-1">
            <div className={cn("h-1.5 rounded-full", i === 0 ? "bg-signal" : i === 1 ? "bg-signal/55" : "bg-signal/25")} />
            <p className="mt-1.5 text-[11px] font-medium text-ink-soft">{b.name}</p>
            <p className="text-[11px] text-ink-mute">Weeks {i * 4 + 1}–{i * 4 + 4}</p>
          </div>
        ))}
      </div>

      <div className="mt-5 space-y-2">
        {plan.days.map((day, i) => (
          <div key={`${day.name}-${i}`} className="rounded-2xl border border-line bg-bone/50 p-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-semibold text-ink">
                <span className="tnum mr-2 text-ink-mute">Day {i + 1}</span>
                {day.name}
              </p>
              <p className="min-w-0 flex-1 truncate text-right text-xs text-ink-mute">{day.focus}</p>
              <span className="tnum shrink-0 text-xs text-ink-mute">~{dayMinutes(day.exercises)} min</span>
            </div>
            <ul className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {day.exercises.map((e) => (
                <li key={e.slug} className="flex items-baseline justify-between gap-2 text-[13px]">
                  <ExerciseName name={e.name} className="text-ink-soft" />
                  <span className="tnum shrink-0 text-ink-mute">
                    {e.sets} × {e.unit === "secs" ? durationRange(e.repMin, e.repMax) : `${e.repMin}–${e.repMax}`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PlanWizard({
  mode,
  initial,
  initialName = "",
  after = "/plan",
  first = false,
  importer = false,
}: {
  mode: "signup" | "rebuild";
  initial: Prefs;
  initialName?: string;
  /** Where a rebuilt plan lands (Today's empty card sends it back to Today). */
  after?: string;
  /** There is no plan yet: it is built, not rebuilt. */
  first?: boolean;
  /** Offer "bring your own plan" on the first step (the shared importer): an account that makes its own plan. */
  importer?: boolean;
}) {
  const router = useRouter();
  const [prefs, setPrefs] = useState<Prefs>(initial);
  const [name, setName] = useState(initialName);
  const [step, setStep] = useState(0);
  const [saving, startSaving] = useTransition();
  const { pending, start } = useGuestSignIn();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountWeak, setAccountWeak] = useState(false);
  // A plan read from a file is showing for a check: the wizard steps back and its Continue saves that plan.
  const [imported, setImported] = useState(false);

  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => setPrefs((p) => ({ ...p, [key]: value }));
  const reading = useMemo(() => interpretGoal(prefs.goalText), [prefs.goalText]);

  const steps = [
    {
      title: "What are you training for?",
      body: (
        <div>
          <label className="block">
            <span className="sr-only">Your goal, in your own words</span>
            <textarea
              value={prefs.goalText ?? ""}
              onChange={(e) => setPrefs((p) => ({ ...p, goalText: e.target.value.slice(0, GOAL_TEXT_MAX) }))}
              rows={3}
              maxLength={GOAL_TEXT_MAX}
              placeholder="e.g. Build bigger glutes and legs, but my knees are a bit dodgy"
              className="w-full resize-none rounded-2xl border border-line-strong bg-dusk-raised p-4 text-[17px] leading-relaxed text-ink outline-none transition-shadow placeholder:text-ink-mute focus:border-signal focus:shadow-[0_0_0_3px_rgba(124,199,189,0.18)]"
            />
          </label>
          {/* The four goals, one compact row. Your words above decide the goal when they name one; the highlight shows which. */}
          <div className="mt-4 grid grid-cols-4 gap-2">
            {GOAL_PICKS.map((g) => {
              const Icon = PICK_ICONS[g.key];
              const selected = isPicked(g, { goal: reading.goal ?? prefs.goal, conditions: prefs.conditions });
              return (
                <button
                  key={g.key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setPrefs((p) => applyPick(p, g))}
                  className={cn(
                    "press flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-xl border bg-paper px-1 py-2 text-center text-[12.5px] font-semibold leading-tight",
                    selected ? "border-signal text-ink shadow-[0_0_0_3px_rgba(124,199,189,0.18)]" : "border-line text-ink-soft hover:border-ink/20"
                  )}
                >
                  <Icon className={cn("h-5 w-5 shrink-0", selected ? "text-signal" : "text-ink-mute")} />
                  {g.label}
                </button>
              );
            })}
          </div>
        </div>
      ),
    },
    {
      title: "How much lifting have you done?",
      hint: "Newer lifters progress on less work, so the plan starts lighter on volume.",
      body: (
        <div className="space-y-2.5">
          {(Object.keys(EXPERIENCE) as Experience[]).map((x) => (
            <Choice key={x} selected={prefs.experience === x} onClick={() => set("experience", x)} title={EXPERIENCE[x].label} blurb={EXPERIENCE[x].blurb} />
          ))}
        </div>
      ),
    },
    {
      title: "What does your week look like?",
      hint: "Pick what you can keep up. A plan you follow beats a perfect one you don't.",
      body: (
        <div className="space-y-6">
          <div>
            <p className="mb-2.5 text-sm font-medium text-ink-soft">Days per week</p>
            <div className="flex gap-1.5 sm:gap-2">
              {DAYS_PER_WEEK.map((d) => (
                <Pill key={d} selected={prefs.daysPerWeek === d} onClick={() => set("daysPerWeek", d)}>
                  {d}
                </Pill>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2.5 text-sm font-medium text-ink-soft">Time per session</p>
            <div className="flex gap-2">
              {([30, 45, 60, 75] as const).map((m) => (
                <Pill key={m} selected={prefs.minutes === m} onClick={() => set("minutes", m)}>
                  {m}
                  <span className="ml-0.5 text-xs font-medium opacity-70">min</span>
                </Pill>
              ))}
            </div>
          </div>
        </div>
      ),
    },
    {
      title: "What can you train with?",
      hint: "Every exercise in your plan will match the equipment you have.",
      body: (
        <div className="space-y-2.5">
          {(Object.keys(EQUIPMENT) as Equipment[]).map((q) => (
            <Choice key={q} selected={prefs.equipment === q} onClick={() => set("equipment", q)} title={EQUIPMENT[q].label} blurb={EQUIPMENT[q].blurb} icon={EQUIPMENT_ICONS[q]} />
          ))}
        </div>
      ),
    },
    ...(mode === "signup"
      ? [
          {
            title: "Last thing — create your account",
            hint: "Your plan and everything you log are saved to it, so you can pick up on any device.",
            body: (
              <form
                id="create-account"
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
                className="space-y-3"
              >
                <label className="block">
                  <span className="sr-only">First name</span>
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder="First name" required maxLength={40} autoComplete="given-name" className={inputClass} />
                </label>
                <CredentialFields email={email} password={password} onEmail={setEmail} onPassword={(v) => { setPassword(v); setAccountWeak(false); }} newPassword />
                <Problem text={accountError} weak={accountWeak} onUseAnyway={() => void signUp(true)} busy={creating} />
                <GoogleButton
                  callbackUrl="/today"
                  label="Or continue with Google"
                  beforeRedirect={() => {
                    // Built from these answers as soon as they land on Today.
                    try {
                      localStorage.setItem(PENDING_PLAN_KEY, JSON.stringify({ prefs, at: Date.now() }));
                    } catch {}
                  }}
                />
              </form>
            ),
          },
        ]
      : []),
  ];

  const last = step === steps.length - 1;
  const busy = saving || creating || pending != null;

  async function signUp(allowWeak = false) {
    setAccountError(null);
    setAccountWeak(false);
    setCreating(true);
    const res = await createAccount({ name, email, password, prefs, allowWeak, timeZone: browserZone() });
    if (!res.ok) {
      setAccountError(res.error);
      setAccountWeak(res.weak === true);
      setCreating(false);
      return;
    }
    if (await signInWithPassword(email, password)) {
      window.location.assign("/today");
      return;
    }
    // The account exists; signing in is the only step left.
    window.location.assign("/login");
  }

  function submit() {
    if (mode === "signup") {
      void signUp();
      return;
    }
    startSaving(async () => {
      try {
        await rebuildPlan(prefs);
        toast.success("Your new plan is ready");
        router.push(after);
        if (after === location.pathname) router.refresh();
      } catch {
        toast.error("Couldn't rebuild your plan. Please try again.");
      }
    });
  }

  const current = steps[step];

  return (
    <>
      <div className={cn("grid gap-8", mode === "signup" && "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-12")}>
        <div>
          <div className="mb-6 flex items-center gap-1.5" aria-label={`Step ${step + 1} of ${steps.length}`}>
            {steps.map((_, i) => (
              <span key={i} className={cn("h-1.5 flex-1 rounded-full transition-colors duration-300", i <= step ? "bg-signal" : "bg-ink/10")} />
            ))}
          </div>

          <div key={step} className="rise">
            <h1 className="font-display text-[34px] leading-[1.1] text-ink sm:text-[40px]">{current.title}</h1>
            {"hint" in current && current.hint && <p className="mt-2.5 text-[15px] leading-relaxed text-ink-mute">{current.hint}</p>}
            {!imported && <div className="mt-7">{current.body}</div>}
            {step === 0 && importer && (
              <div className={imported ? "mt-7" : "rule mt-8 pt-6"}>
                {!imported && <p className="eyebrow mb-2">Or bring your own plan</p>}
                <AthleteImport saveLabel="Continue" title="Drop your plan here, or choose a file" onRead={setImported} />
              </div>
            )}
          </div>

          <div className={cn("mt-8 flex items-center gap-3", imported && "hidden")}>
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => s - 1)}
                disabled={busy}
                className="press flex h-[52px] items-center gap-2 rounded-2xl border border-line bg-paper px-5 text-[15px] font-medium text-ink-soft hover:border-ink/20"
              >
                <ArrowLeft className="h-4 w-4" /> Back
              </button>
            )}
            <button
              type={last && mode === "signup" ? "submit" : "button"}
              form={last && mode === "signup" ? "create-account" : undefined}
              onClick={last && mode === "signup" ? undefined : () => (last ? submit() : setStep((s) => s + 1))}
              disabled={busy}
              className="press flex h-[52px] flex-1 items-center justify-center gap-2 rounded-2xl bg-dusk-button px-6 text-[15px] font-semibold text-dusk-button-text hover:bg-dusk-button/85 disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : last ? (
                <>{mode === "signup" ? "Create account & build my plan" : first ? "Build my plan" : "Rebuild my plan"} <Sparkles className="h-4 w-4" /></>
              ) : (
                <>Continue <ArrowRight className="h-4 w-4" /></>
              )}
            </button>
          </div>
          {mode === "signup" && step === 0 && (
            <p className="mt-4 text-center text-[13px] text-ink-mute">
              Coaching clients?{" "}
              <Link href="/start/coach" className="font-semibold text-signal underline-offset-4 hover:underline">
                I coach people
              </Link>
            </p>
          )}
          {mode === "signup" && last && (
            <p className="mt-4 text-center text-[13px] text-ink-mute">
              Just looking?{" "}
              <button type="button" onClick={() => start({ name, prefs })} disabled={busy} className="font-semibold text-signal underline-offset-4 hover:underline">
                Try it without an account
              </button>
            </p>
          )}
          {mode === "rebuild" && !first && !imported && (
            <p className="mt-4 text-[13px] leading-relaxed text-ink-mute">
              Rebuilding starts a fresh 12 weeks from today. Everything you&apos;ve logged stays, so your charts carry on.
            </p>
          )}
        </div>

        {/* While a plan read from a file is showing, that is the plan: no generated one beside it. */}
        {!imported && mode === "signup" && <PlanPreview prefs={prefs} fromWords={isCustomGoal(prefs.goalText)} className="lg:sticky lg:top-24 lg:self-start" />}
      </div>
      <BuildingOverlay mode={creating ? "plan" : pending} />
    </>
  );
}
