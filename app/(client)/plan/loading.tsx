/** Plan's frame, shown the instant the tab is tapped: the heading, the week's seven days, the day's card. */
export default function Loading() {
  return (
    <div className="fade-in pt-4" aria-busy="true" aria-label="Loading plan">
      <div className="skeleton h-4 w-40" />
      <div className="skeleton mt-3 h-10 w-64" />
      <div className="mt-6 grid grid-cols-7 gap-2">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="skeleton h-[76px] !rounded-2xl" />
        ))}
      </div>
      <div className="skeleton mt-6 h-[220px] w-full !rounded-[22px]" />
    </div>
  );
}
