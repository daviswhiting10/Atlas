"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { writeDraftPlan } from "@/lib/actions/coach-plan";
import { WriteProgress } from "@/components/coach/WriteProgress";
import { cn } from "@/lib/utils";

const field = "block w-full min-w-0 resize-y rounded-xl border border-[rgba(230,226,219,0.4)] bg-dusk-raised px-4 py-3 text-[16px] leading-relaxed text-ink outline-none placeholder:text-ink-mute focus:border-signal focus:shadow-[0_0_0_3px_rgba(124,199,189,0.28)] disabled:opacity-70";

/**
 * "Describe it": a few words, and Atlas writes a draft plan from them and what is known about the client (their goal,
 * intake notes, training so far). The draft opens for review; nothing reaches the client until the coach assigns it.
 * The words stay in the box through a failure. `prefill` is the goal and the latest intake note (server side).
 */
export function DescribeIt({ clientId, firstName, prefill, canWrite, hasDraft }: { clientId: string; firstName: string; prefill: string; canWrite: boolean; hasDraft: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(prefill);
  const [error, setError] = useState<{ message: string; cap: boolean } | null>(null);
  const [pending, start] = useTransition();
  const [going, setGoing] = useState(false);
  const busy = pending || going;

  function write() {
    setError(null);
    start(async () => {
      const res = await writeDraftPlan({ clientId, prompt: text.trim() });
      if (!res.ok) return void setError({ message: res.error, cap: res.code === "ai_cap" });
      setGoing(true); // keep the steps on screen until the draft page has arrived
      router.push(`/clients/${clientId}/programs/${res.assignmentId}`);
    });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && canWrite) write();
      }}
    >
      <label htmlFor="describe-it" className="mb-1.5 block text-[14px] font-semibold text-ink">
        What should {firstName}&apos;s plan be?
      </label>
      <textarea
        id="describe-it"
        rows={3}
        maxLength={2000}
        value={text}
        readOnly={busy}
        disabled={!canWrite}
        onChange={(e) => setText(e.target.value)}
        placeholder="4 days a week, fat loss, bad left knee"
        className={field}
      />
      <p className="mt-2 text-[14px] text-ink-mute">Atlas also uses what you know about {firstName}: their goal, notes from intake and any training they have logged.</p>
      {!canWrite && <p className="mt-3 text-[14px] text-ink-mute">Not available in the demo.</p>}
      {error && (
        <div role="alert" className="mt-3 text-[14px] text-destructive">
          <p>{error.message}</p>
          {error.cap && <p className="mt-1 text-ink-mute">You can still use one of your programs or import a file.</p>}
        </div>
      )}
      <button
        type="submit"
        disabled={busy || !canWrite}
        className={cn("press mt-4 flex h-[52px] w-full items-center justify-center rounded-xl bg-dusk-button text-[16px] font-semibold text-dusk-button-text disabled:opacity-60 sm:w-auto sm:px-8")}
      >
        {busy ? "Writing the plan…" : error && !error.cap ? "Try again" : hasDraft ? "Write another draft" : "Write a draft"}
      </button>
      {busy && <WriteProgress className="mt-3" />}
      <p className="mt-2 text-[14px] text-ink-mute">
        {hasDraft ? `This makes a second draft. ` : ""}You review it before anything reaches {firstName}. It uses one AI request.
      </p>
    </form>
  );
}
