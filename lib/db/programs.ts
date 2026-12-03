import { randomUUID } from "crypto";
import { prisma } from "./client";
import { planSessionSource, withDerivedStatus } from "@/lib/sessions/status";
import type { ProgramBody, UpdateAssignedWorkoutInput } from "@/lib/validations/program";

// ─── Program library ──────────────────────────────────────────────────────────

export async function getPrograms(workspaceId: string) {
  return prisma.program.findMany({
    where: { workspaceId, deletedAt: null },
    orderBy: { updatedAt: "desc" },
    include: {
      _count: { select: { assignments: true, blocks: true } },
      blocks: { select: { _count: { select: { workouts: true } } } },
    },
  });
}

export async function getProgram(id: string, workspaceId: string) {
  return prisma.program.findFirst({
    where: { id, workspaceId, deletedAt: null },
    include: {
      blocks: {
        orderBy: { order: "asc" },
        include: {
          workouts: {
            orderBy: { order: "asc" },
            include: {
              exercises: {
                orderBy: { order: "asc" },
                include: { exercise: { select: { id: true, name: true, movementPattern: true, equipment: true } } },
              },
            },
          },
        },
      },
    },
  });
}

/** An id made here, so rows can be written in one batch and still point at each other (same form as lib/plan/persist). */
const newId = () => randomUUID().replace(/-/g, "");

export async function upsertProgram(
  workspaceId: string,
  data: ProgramBody,
  existingId?: string,
  /** isTemplate false: a program made for one client's plan (a coach's AI draft), kept out of My programs. New programs only. */
  opts: { isTemplate?: boolean } = {}
) {
  const durationWeeks = data.blocks.reduce((sum, b) => sum + b.weeks, 0);

  return prisma.$transaction(async (tx) => {
    // 1. Upsert program header
    const program = existingId
      ? await tx.program.update({
          where: { id: existingId },
          data: {
            name: data.name,
            description: data.description ?? null,
            goalTags: data.goalTags ?? undefined,
            durationWeeks,
            updatedAt: new Date(),
          },
        })
      : await tx.program.create({
          data: {
            workspaceId,
            name: data.name,
            description: data.description ?? null,
            goalTags: data.goalTags ?? undefined,
            durationWeeks,
            isTemplate: opts.isTemplate ?? true,
          },
        });

    // A new program (an import, a copy): nothing to reconcile, so every row goes in one batch per table. Row by row,
    // a 4-week plan is ~85 round trips and can run past the transaction's time limit.
    const fresh = !existingId && data.blocks.every((b) => !b.id && b.workouts.every((w) => !w.id && w.exercises.every((e) => !e.id)));
    if (fresh) {
      const blocks: Array<{ id: string; workspaceId: string; programId: string; name: string; order: number; weeks: number }> = [];
      const workouts: Array<{ id: string; workspaceId: string; blockId: string; name: string; dayOfWeek: number; order: number; isTemplate: boolean }> = [];
      const exercises: Array<{ workspaceId: string; workoutId: string; exerciseId: string; order: number; prescribedSets: never; notes: string | null; section: string | null }> = [];
      for (const block of data.blocks) {
        const blockId = newId();
        blocks.push({ id: blockId, workspaceId, programId: program.id, name: block.name, order: block.order, weeks: block.weeks });
        for (const workout of block.workouts) {
          const workoutId = newId();
          workouts.push({ id: workoutId, workspaceId, blockId, name: workout.name, dayOfWeek: workout.dayOfWeek, order: workout.order, isTemplate: true });
          for (const ex of workout.exercises) {
            exercises.push({ workspaceId, workoutId, exerciseId: ex.exerciseId, order: ex.order, prescribedSets: ex.prescribedSets as never, notes: ex.notes ?? null, section: ex.section ?? null });
          }
        }
      }
      if (blocks.length) await tx.block.createMany({ data: blocks });
      if (workouts.length) await tx.workout.createMany({ data: workouts });
      if (exercises.length) await tx.workoutExercise.createMany({ data: exercises });
      return program;
    }

    // 2. Reconcile blocks: delete blocks not in incoming data
    const incomingBlockIds = data.blocks.filter((b) => b.id).map((b) => b.id!);
    if (existingId) {
      await tx.block.deleteMany({
        where: { programId: program.id, id: { notIn: incomingBlockIds } },
      });
    }

    // 3. Upsert each block
    for (const block of data.blocks) {
      const savedBlock = block.id
        ? await tx.block.update({
            where: { id: block.id },
            data: { name: block.name, order: block.order, weeks: block.weeks },
          })
        : await tx.block.create({
            data: {
              workspaceId,
              programId: program.id,
              name: block.name,
              order: block.order,
              weeks: block.weeks,
            },
          });

      // 4. Reconcile workouts within this block
      const incomingWorkoutIds = block.workouts.filter((w) => w.id).map((w) => w.id!);
      if (block.id) {
        await tx.workout.deleteMany({
          where: { blockId: savedBlock.id, id: { notIn: incomingWorkoutIds } },
        });
      }

      for (const workout of block.workouts) {
        const savedWorkout = workout.id
          ? await tx.workout.update({
              where: { id: workout.id },
              data: {
                name: workout.name,
                dayOfWeek: workout.dayOfWeek,
                order: workout.order,
              },
            })
          : await tx.workout.create({
              data: {
                workspaceId,
                blockId: savedBlock.id,
                name: workout.name,
                dayOfWeek: workout.dayOfWeek,
                order: workout.order,
                isTemplate: true,
              },
            });

        // 5. Reconcile exercises within this workout
        const incomingExIds = workout.exercises.filter((e) => e.id).map((e) => e.id!);
        if (workout.id) {
          await tx.workoutExercise.deleteMany({
            where: { workoutId: savedWorkout.id, id: { notIn: incomingExIds } },
          });
        }

        for (const ex of workout.exercises) {
          if (ex.id) {
            await tx.workoutExercise.update({
              where: { id: ex.id },
              data: {
                exerciseId: ex.exerciseId,
                order: ex.order,
                prescribedSets: ex.prescribedSets,
                notes: ex.notes ?? null,
                section: ex.section ?? null,
              },
            });
          } else {
            await tx.workoutExercise.create({
              data: {
                workspaceId,
                workoutId: savedWorkout.id,
                exerciseId: ex.exerciseId,
                order: ex.order,
                prescribedSets: ex.prescribedSets,
                notes: ex.notes ?? null,
                section: ex.section ?? null,
              },
            });
          }
        }
      }
    }

    return program;
  });
}

export async function duplicateProgram(id: string, workspaceId: string) {
  const source = await prisma.program.findFirst({
    where: { id, workspaceId, deletedAt: null },
    include: {
      blocks: {
        orderBy: { order: "asc" },
        include: {
          workouts: {
            orderBy: { order: "asc" },
            include: { exercises: { orderBy: { order: "asc" } } },
          },
        },
      },
    },
  });
  if (!source) return null;

  return prisma.$transaction(async (tx) => {
    const copy = await tx.program.create({
      data: {
        workspaceId,
        name: `${source.name} (Copy)`,
        description: source.description,
        goalTags: source.goalTags ?? undefined,
        durationWeeks: source.durationWeeks,
        isTemplate: true,
        isDraft: source.isDraft,
      },
    });

    for (const block of source.blocks) {
      const newBlock = await tx.block.create({
        data: {
          workspaceId,
          programId: copy.id,
          name: block.name,
          order: block.order,
          weeks: block.weeks,
          phase: block.phase ?? undefined,
        },
      });

      for (const workout of block.workouts) {
        const newWorkout = await tx.workout.create({
          data: {
            workspaceId,
            blockId: newBlock.id,
            name: workout.name,
            dayOfWeek: workout.dayOfWeek,
            order: workout.order,
            isTemplate: true,
          },
        });

        for (const ex of workout.exercises) {
          await tx.workoutExercise.create({
            data: {
              workspaceId,
              workoutId: newWorkout.id,
              exerciseId: ex.exerciseId,
              order: ex.order,
              prescribedSets: ex.prescribedSets as never,
              notes: ex.notes,
              section: ex.section,
            },
          });
        }
      }
    }

    return copy;
  });
}

export async function softDeleteProgram(id: string, workspaceId: string) {
  return prisma.program.updateMany({
    where: { id, workspaceId },
    data: { deletedAt: new Date() },
  });
}

// ─── Assignments ──────────────────────────────────────────────────────────────

export async function assignProgram(
  workspaceId: string,
  programId: string,
  clientId: string,
  startDate: Date,
  name?: string,
  /** "PAUSED": a coach's draft, never live even for a moment. */
  status: "ACTIVE" | "PAUSED" = "ACTIVE"
) {
  const program = await prisma.program.findFirst({
    where: { id: programId, workspaceId, deletedAt: null },
    include: {
      blocks: {
        orderBy: { order: "asc" },
        include: {
          workouts: {
            orderBy: { order: "asc" },
            include: { exercises: { orderBy: { order: "asc" } } },
          },
        },
      },
    },
  });
  if (!program) throw new Error("Program not found");

  return prisma.$transaction(async (tx) => {
    const assignment = await tx.programAssignment.create({
      data: {
        workspaceId,
        clientId,
        sourceProgramId: programId,
        name: name ?? program.name,
        startDate,
        status,
      },
    });

    // Every scheduled workout and its exercises, written in two batches (row by row was ~80 round trips for 4 weeks).
    const workouts: Array<{ id: string; workspaceId: string; programAssignmentId: string; sourceWorkoutId: string; name: string; scheduledDate: Date; loggedBy: "TRAINER"; status: "PLANNED"; order: number }> = [];
    const exercises: Array<{ workspaceId: string; assignedWorkoutId: string; exerciseId: string; order: number; prescribedSets: never; notes: string | null; section: string | null }> = [];
    let blockStartOffset = 0;
    for (const block of program.blocks) {
      for (let week = 0; week < block.weeks; week++) {
        for (const workout of block.workouts) {
          const dayOffset = blockStartOffset + week * 7 + ((workout.dayOfWeek ?? 1) - 1);
          const scheduledDate = new Date(startDate);
          scheduledDate.setDate(scheduledDate.getDate() + dayOffset);
          const id = newId();
          workouts.push({ id, workspaceId, programAssignmentId: assignment.id, sourceWorkoutId: workout.id, name: workout.name, scheduledDate, loggedBy: "TRAINER", status: "PLANNED", order: workout.order ?? 1 });
          for (const ex of workout.exercises) {
            exercises.push({ workspaceId, assignedWorkoutId: id, exerciseId: ex.exerciseId, order: ex.order, prescribedSets: ex.prescribedSets as never, notes: ex.notes ?? null, section: ex.section ?? null });
          }
        }
      }
      blockStartOffset += block.weeks * 7;
    }
    if (workouts.length) await tx.assignedWorkout.createMany({ data: workouts });
    if (exercises.length) await tx.assignedWorkoutExercise.createMany({ data: exercises });

    return assignment;
  });
}

export async function getAssignment(id: string, workspaceId: string) {
  const assignment = await prisma.programAssignment.findFirst({
    where: { id, workspaceId },
    include: {
      client: { select: { id: true, fullName: true } },
      sourceProgram: { select: { id: true, name: true } },
      assignedWorkouts: {
        orderBy: [{ scheduledDate: "asc" }, { order: "asc" }],
        include: {
          workoutLog: { select: { completedAt: true } },
          exercises: {
            orderBy: { order: "asc" },
            include: {
              exercise: {
                select: { id: true, name: true, movementPattern: true, equipment: true },
              },
            },
          },
        },
      },
    },
  });

  if (!assignment) return null;
  // Done is read from the session.
  assignment.assignedWorkouts = assignment.assignedWorkouts.map(withDerivedStatus);

  // ── Repair null sections from source workout exercises ──────────────────────
  // Sections may be null for workouts assigned before the section field was added.
  // Fall back to the template WorkoutExercise.section, matching by order.
  for (const workout of assignment.assignedWorkouts) {
    const anyMissing = workout.exercises.some((e) => e.section == null);
    if (anyMissing && workout.sourceWorkoutId) {
      const sourceExs = await prisma.workoutExercise.findMany({
        where: { workoutId: workout.sourceWorkoutId },
        select: { order: true, section: true },
      });
      const sectionByOrder = new Map(sourceExs.map((e) => [e.order, e.section ?? null]));
      for (const ex of workout.exercises) {
        if (ex.section == null) {
          ex.section = sectionByOrder.get(ex.order) ?? null;
        }
      }
    }
  }

  return assignment;
}

export async function updateAssignedWorkout(
  id: string,
  workspaceId: string,
  data: UpdateAssignedWorkoutInput
) {
  return prisma.$transaction(async (tx) => {
    // Verify ownership
    const existing = await tx.assignedWorkout.findFirst({
      where: { id, workspaceId },
      include: { exercises: true, workoutLog: { select: { id: true, completedAt: true } } },
    });
    if (!existing) throw new Error("Not found");

    // Validate CLIENT mode: all sets must have repMin and repMax (already enforced by Zod,
    // but re-check here per spec requirement)
    const targetLoggedBy = data.loggedBy ?? existing.loggedBy;
    if (targetLoggedBy === "CLIENT" && data.exercises) {
      for (const ex of data.exercises) {
        for (const set of ex.prescribedSets) {
          if (set.repMin == null || set.repMax == null) {
            throw new Error("CLIENT mode requires repMin and repMax on every set");
          }
        }
      }
    }

    // Update workout header
    const newScheduledDate = data.scheduledDate != null ? new Date(data.scheduledDate) : null;
    await tx.assignedWorkout.update({
      where: { id },
      data: {
        ...(data.name != null && { name: data.name }),
        ...(data.notes !== undefined && { notes: data.notes }),
        ...(data.loggedBy != null && { loggedBy: data.loggedBy }),
        // LOGGED isn't stored: marking a workout done finishes its session (below).
        ...(data.status != null && { status: data.status === "LOGGED" ? "PLANNED" : data.status }),
        ...(newScheduledDate != null && { scheduledDate: newScheduledDate }),
      },
    });

    // If resetting to PLANNED, delete the associated WorkoutLog (and cascade SetLogs)
    if (data.status === "PLANNED" && existing.workoutLog) {
      await tx.workoutLog.delete({ where: { id: existing.workoutLog.id } });
    }

    // Marked done: the session is finished (one with no sets if nothing was logged), dated today.
    // Moving the scheduled day never changes a session's date: that is the day it was done.
    if (data.status === "LOGGED") {
      if (existing.workoutLog) {
        if (!existing.workoutLog.completedAt) {
          await tx.workoutLog.update({ where: { id: existing.workoutLog.id }, data: { completedAt: new Date() } });
          // Marked done by the coach: the coach finished it (unless the caller said who).
          if (data.loggedBy == null) await tx.assignedWorkout.update({ where: { id }, data: { loggedBy: "TRAINER" } });
        }
      } else {
        const plan = await tx.programAssignment.findUniqueOrThrow({
          where: { id: existing.programAssignmentId },
          select: { clientId: true, sourceProgram: { select: { isTemplate: true } } },
        });
        const now = new Date();
        await tx.workoutLog.create({
          data: { clientId: plan.clientId, assignedWorkoutId: id, source: planSessionSource(plan.sourceProgram), date: now, completedAt: now },
        });
        if (data.loggedBy == null) await tx.assignedWorkout.update({ where: { id }, data: { loggedBy: "TRAINER" } });
      }
    }

    // Reconcile exercises if provided
    if (data.exercises != null) {
      const incomingIds = data.exercises.filter((e) => e.id).map((e) => e.id!);
      await tx.assignedWorkoutExercise.deleteMany({
        where: { assignedWorkoutId: id, id: { notIn: incomingIds } },
      });

      for (const ex of data.exercises) {
        if (ex.id) {
          await tx.assignedWorkoutExercise.update({
            where: { id: ex.id },
            data: {
              exerciseId: ex.exerciseId,
              order: ex.order,
              prescribedSets: ex.prescribedSets,
              notes: ex.notes ?? null,
              section: ex.section ?? null,
            },
          });
        } else {
          await tx.assignedWorkoutExercise.create({
            data: {
              workspaceId,
              assignedWorkoutId: id,
              exerciseId: ex.exerciseId,
              order: ex.order,
              prescribedSets: ex.prescribedSets,
              notes: ex.notes ?? null,
              section: ex.section ?? null,
            },
          });
        }
      }
    }

    return tx.assignedWorkout.findFirst({
      where: { id },
      include: { exercises: { orderBy: { order: "asc" }, include: { exercise: { select: { id: true, name: true } } } } },
    });
  });
}
