/** The coach's Dashboard frame, shown the instant the tab is tapped: the heading, the filters, the first client cards. */
export default function Loading() {
  return (
    <div className="fade-in" aria-busy="true" aria-label="Loading clients">
      <div className="skeleton h-10 w-40" />
      <div className="mt-4 flex gap-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton h-10 w-24 !rounded-full" />
        ))}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton h-[118px] !rounded-[20px]" />
        ))}
      </div>
    </div>
  );
}
