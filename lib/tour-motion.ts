/** The timing of the tour's live Progress screen. Pure: no DOM. */
/** The strength line draws left to right over this long; the "+33%" counts up over the same time. */
export const DRAW_MS = 1200;
/** Deload labels fade in once the line has drawn. */
export const LABELS_FADE_MS = 500;
/** The heatmap's columns fill left to right over this long (each column's own fade is COLUMN_FADE_MS). */
export const HEAT_MS = 1000;
export const COLUMN_FADE_MS = 300;
/** The whole sequence, from when the screen scrolls into view. */
export const TOTAL_MS = Math.max(DRAW_MS + LABELS_FADE_MS, HEAT_MS);

/** The number shown `elapsed` ms into a count to `target` over `duration` (linear, like the line: they arrive together). */
export function countAt(target: number, elapsed: number, duration: number = DRAW_MS): number {
  if (duration <= 0 || elapsed >= duration) return target;
  if (elapsed <= 0) return 0;
  return Math.round((target * elapsed) / duration);
}

/** The delay of column `i` of `n` so the last one starts COLUMN_FADE_MS before HEAT_MS is up. */
export function columnDelay(i: number, n: number): number {
  if (n <= 1) return 0;
  return Math.round(((HEAT_MS - COLUMN_FADE_MS) * i) / (n - 1));
}
