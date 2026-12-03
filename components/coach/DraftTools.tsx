"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { regenerateDraftPlan, saveDraftToLibrary } from "@/lib/actions/coach-plan";
import { WriteProgress } from "@/components/coach/WriteProgress";
import { cn } from "@/lib/utils";

const secondary = "press inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-[rgba(230,226,219,0.4)] px-4 text-[14px] font-semibold text-ink disabled:opacity-60";

/**
 * On a draft's page, under Assign: Regenerate (the words the draft was written from, editable; the current draft stays on screen
 * and unchanged until the new one is written) and Save to My programs (one tap, then "Saved": a second tap would make a copy).
 */
export function DraftTools({ clientId, assignmentId, prompt, firstName, canWrite }: { clientId: string; assignmentId: string; prompt: string; firstName: string; canWrite: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(prompt);
  const [error, setError] = useState<{ message: string; cap: boolean } | null>(null);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const [saving, startSave] = useTransition();
  // A different draft (after Regenerate): everything starts again for it, so Save to My programs is available for the new one.
  useEffect(() => {
    setOpen(false);
    setText(prompt);
    setError(null);
    setSaved(false);
  }, [assignmentId, prompt]);

  function again() {
    setError(null);
    start(async () => {
      const res = await regenerateDraftPlan({ clientId, assignmentId, ...(text.trim() ? { prompt: text.trim() } : {}) });
      if (!res.ok) return void setError({ message: res.error, cap: res.code === "ai_cap" });
      router.replace(`/clients/${clientId}/programs/${res.assignmentId}`);
    });
  }
  function save() {
    startSave(async () => {
      const res = await saveDraftToLibrary({ clientId, assignmentId });
      if (!res.ok) return void toast.error(res.error);
      setSaved(true);
      toast.success(`Saved to My programs as ${res.name}`);
    });
  }

  return (
    <div className="surface p-5">
      <p className="eyebrow">Written from</p>
      <p className="mt-1.5 text-[14px] leading-relaxed text-ink-soft">{prompt || "No words were kept for this draft."}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={!canWrite || pending} className={cn(secondary, open && "border-signal bg-signal/15")}>
          Regenerate
        </button>
        <button type="button" onClick={save} disabled={saving || saved} className={secondary}>
          {saved ? (
            <>
              <Check className="h-4 w-4 text-signal" aria-hidden /> Saved
            </>
          ) : (
            "Save to My programs"
          )}
        </button>
      </div>
      {open && (
        <div className="mt-4">
          <label htmlFor="regen" className="block text-[14px] font-semibold text-ink">
            What to ask for this time
          </label>
          <p className="mt-0.5 text-[14px] text-ink-mute">The words this draft was written from. Change anything.</p>
          <textarea
            id="regen"
            rows={4}
            maxLength={2000}
            value={text}
            readOnly={pending}
            onChange={(e) => setText(e.target.value)}
            className="mt-2 block w-full min-w-0 resize-y rounded-xl border border-[rgba(230,226,219,0.4)] bg-dusk-raised px-4 py-3 text-[16px] leading-relaxed text-ink outline-none focus:border-signal focus:shadow-[0_0_0_3px_rgba(124,199,189,0.28)]"
          />
          {error && (
            <p role="alert" className="mt-2 text-[14px] text-destructive">
              {error.message}
            </p>
          )}
          <button type="button" onClick={again} disabled={pending} className="press mt-3 flex h-[52px] w-full items-center justify-center rounded-xl bg-dusk-button text-[16px] font-semibold text-dusk-button-text disabled:opacity-60">
            {pending ? "Writing the plan…" : error && !error.cap ? "Try again" : "Write again"}
          </button>
          {pending && <WriteProgress className="mt-3" />}
          <p className="mt-2 text-[14px] text-ink-mute">The current draft stays until the new one is written. It uses one AI request, and {firstName} sees nothing until you assign.</p>
        </div>
      )}
    </div>
  );
}
