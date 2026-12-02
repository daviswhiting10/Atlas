import Link from "next/link";

/** On the client's page when a draft is waiting: a way to it, so "Describe it" never quietly makes a second one. */
export function DraftNotice({ clientId, firstName, draft }: { clientId: string; firstName: string; draft: { id: string; name: string } }) {
  return (
    <div className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-signal/50 p-4 sm:max-w-xl">
      <div className="min-w-0">
        <p className="text-[16px] font-semibold text-ink">You have a draft to review</p>
        <p className="truncate text-[14px] text-ink-mute">
          {draft.name}. {firstName} can&apos;t see it until you assign it.
        </p>
      </div>
      <Link href={`/clients/${clientId}/programs/${draft.id}`} className="press inline-flex h-11 shrink-0 items-center rounded-xl bg-dusk-button px-4 text-[14px] font-semibold text-dusk-button-text">
        Open draft
      </Link>
    </div>
  );
}
