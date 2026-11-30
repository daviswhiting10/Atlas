/** Today's frame, shown the instant the tab is tapped (after the 5 minutes a prefetch lasts, the page is read again): the greeting, this week's workout, the prompt box. */
export default function Loading() {
  return (
    <div className="fade-in pt-4" aria-busy="true" aria-label="Loading today">
      <div className="skeleton h-11 w-44" />
      <div className="skeleton mt-6 h-[200px] w-full !rounded-[22px]" />
      <div className="skeleton mt-4 h-14 w-full !rounded-[22px]" />
    </div>
  );
}
