/** You's frame, shown the instant the tab is tapped: the plan card, the goals, the settings rows. */
export default function Loading() {
  return (
    <div className="fade-in pt-4" aria-busy="true" aria-label="Loading you">
      <div className="skeleton h-14 w-52" />
      <div className="skeleton mt-6 h-[96px] w-full !rounded-[22px]" />
      <div className="skeleton mt-6 h-12 w-full !rounded-2xl" />
      <div className="skeleton mt-3 h-12 w-full !rounded-2xl" />
    </div>
  );
}
