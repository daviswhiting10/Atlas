import Link from "next/link";

const link = "press inline-flex h-11 shrink-0 items-center rounded-xl border border-[rgba(230,226,219,0.4)] px-4 text-[14px] font-semibold text-ink";

/**
 * On the client's page when a draft is waiting: a way to it, so "Describe it" never quietly makes a second one. One draft:
 * a line and a link. Two or more: "2 drafts to review", each with its own link. The links are outlined: the page's one
 * primary button is Log session.
 */
export function DraftNotice({ clientId, firstName, drafts }: { clientId: string; firstName: string; drafts: Array<{ id: string; name: string }> }) {
  if (drafts.length === 0) return null;
  const href = (id: string) => `/clients/${clientId}/programs/${id}`;
  if (drafts.length === 1) {
    const d = drafts[0];
    return (
      <div className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-signal/50 p-4 sm:max-w-xl">
        <div className="min-w-0">
          <p className="text-[16px] font-semibold text-ink">You have a draft to review</p>
          <p className="truncate text-[14px] text-ink-mute">
            {d.name}. {firstName} can&apos;t see it until you assign it.
          </p>
        </div>
        <Link href={href(d.id)} className={link}>
          Open draft
        </Link>
      </div>
    );
  }
  return (
    <div className="mb-6 rounded-xl border border-signal/50 p-4 sm:max-w-xl">
      <p className="text-[16px] font-semibold text-ink">{drafts.length} drafts to review</p>
      <p className="text-[14px] text-ink-mute">{firstName} can&apos;t see any of them until you assign one.</p>
      <ul className="mt-2 divide-y divide-line border-t border-line">
        {drafts.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 truncate text-[16px] text-ink">{d.name}</span>
            <Link href={href(d.id)} aria-label={`Open draft ${d.name}`} className={link}>
              Open
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
