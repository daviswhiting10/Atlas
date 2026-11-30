import { format, parseISO } from "date-fns";
import { getProgress } from "@/lib/athlete/data";
import { ExerciseName } from "@/components/ExerciseName";
import { formatValue } from "@/lib/plan/overload";

/** You → Records: the newest personal records (the best weight on each lift). Streamed in; nothing when there are none. */
export async function YouRecords() {
  const { recentPRs } = await getProgress();
  if (recentPRs.length === 0) return null;
  return (
    <section className="mt-7" aria-label="Records">
      <h2 className="mb-1 flex min-h-11 items-center text-[13px] font-semibold uppercase tracking-[0.1em] text-ink-mute">Records</h2>
      <ul className="divide-y divide-line border-y border-line">
        {recentPRs.slice(0, 6).map((r, i) => (
          <li key={`${r.exercise}-${r.date}-${i}`} className="flex items-baseline justify-between gap-3 py-3.5">
            <ExerciseName name={r.exercise} className="min-w-0 text-[17px] font-semibold text-ink" />
            <span className="shrink-0 text-[13px] text-ink-mute">
              {formatValue(r.value, "weight")} {r.unit} · {format(parseISO(r.date), "MMM d")}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
