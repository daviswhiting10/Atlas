/**
 * The plain session data the history functions take. Nothing here knows about
 * Prisma: a caller maps its rows to these shapes (see docs/archive-and-chapters.md).
 *
 * `date` is the instant the session was done (never the scheduled day, never
 * when it was logged). `completedAt` is set once the session is finished; the
 * functions in this folder only look at finished sessions.
 */

export type HistorySet = {
  exerciseId: string | null;
  /** lb; null or 0 = bodyweight, band or timed work. */
  weight: number | null;
  reps: number | null;
  rpe?: number | null;
  bandColor?: string | null;
  /** When the set was of a plan exercise logged as cardio: what kind. Such a set is not strength work. */
  cardio?: "RUN" | "WALK" | "OTHER" | null;
  /** An exercise from the mobility group (stretches, foam rolling): counted in minutes, not sets. */
  mobility?: boolean;
  /** The reps are seconds (a plank, a carry, a hold): counted by its time, not as a set, and never as weight × seconds. */
  timed?: boolean;
  /** Bells held (2 = per hand): tonnage only. Null or missing = one. */
  implements?: number | null;
  completed: boolean;
};

export type HistorySession = {
  id: string;
  date: Date;
  completedAt: Date | null;
  /** With cardio beside lifts, the cardio's minutes (work counts them as that cardio); otherwise the session's length. */
  durationMin: number | null;
  /** The whole length of a session whose durationMin is only its cardio, when said or entered. Shown, never counted as work. */
  totalMin?: number | null;
  /** A quick log of cardio or a walk (no plan exercise behind it): what it was. */
  activity?: "RUN" | "WALK" | "OTHER" | null;
  sets: HistorySet[];
};
