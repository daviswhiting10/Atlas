import Link from "next/link";
import { format, parseISO } from "date-fns";
import { endedGoals } from "@/lib/goals/data";

/** You → Programs: the goals that have finished, each opening its program page. The dates are the whole status: a finished program never reads "draft" (the 48-hour sealing window is not shown). Streamed in; nothing when there are none. */
export async function YouPrograms({ clientId }: { clientId: string }) {
  const programs = await endedGoals(clientId);
  if (programs.length === 0) return null;
  return (
    <section className="mt-7" aria-label="Programs">
      <h2 className="mb-1 flex min-h-11 items-center text-[13px] font-semibold uppercase tracking-[0.1em] text-ink-mute">Programs</h2>
      <ul className="divide-y divide-line border-y border-line">
        {programs.map((c) => (
          <li key={c.id}>
            <Link href={`/goals/${c.id}`} className="press flex items-baseline justify-between gap-3 py-3.5 hover:text-ink-soft">
              <span className="min-w-0 text-[17px] font-semibold text-ink">{c.name}</span>
              <span className="shrink-0 text-[13px] text-ink-mute">
                {format(parseISO(c.startDay), "MMM d")}
                {c.endedAt ? ` – ${format(c.endedAt, "MMM d, yyyy")}` : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
