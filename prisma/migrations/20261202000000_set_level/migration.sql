-- Cardio in the logger: the level, resistance or incline set on a cardio machine (a bike's level, a treadmill's
-- incline, a rower's damper), one per set. Never a weight: no volume, record or load reads it. Additive: one nullable
-- column on SetLog, no default, no backfill, no index, no change to an existing row. Older code never reads or writes
-- it, so rolling the code back needs nothing here (the values stay in the column, unread).
-- AlterTable
ALTER TABLE "SetLog" ADD COLUMN     "level" DOUBLE PRECISION;
