-- "What did you do?": the athlete's own words kept with the session made from them, and a whole-session length for a
-- session whose durationMin is only its cardio (a walk beside lifts). Additive: two nullable columns on WorkoutLog, no
-- default, no backfill, no index, no change to an existing row. Older code never reads or writes either column, so
-- rolling the code back needs nothing here; durationMin keeps its meaning.
-- AlterTable
ALTER TABLE "WorkoutLog" ADD COLUMN     "promptText" TEXT,
ADD COLUMN     "totalMin" INTEGER;
