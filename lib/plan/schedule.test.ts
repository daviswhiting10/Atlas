import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { planSchedule, startedToday, type ScheduledWorkout } from "./schedule";
import { calendarWeek, mondayOf, openingMonday, weekGrid } from "./week-grid";
import { weekChips, weekCount } from "@/lib/coach/week";
import { summarizePlan } from "./summary";
import type { PlanOverview, WorkoutSummary } from "./overview";

vi.mock("@/lib/db/client", () => ({ prisma: {} }));

const NY = "America/New_York";
const TODAY = "2026-11-30"; // a Monday

/**
 * Shaped like the owner's plan (ids and dates invented): it starts on Saturday 11/21, so plan weeks run Saturday to Friday,
 * and `order` starts again at 1 each week. Weeks 1 to 3 have six workouts on consecutive days; week 4 has four. 22 in all.
 */
const DAYS: Array<[week: number, dates: string[]]> = [
  [1, ["2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]],
  [2, ["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"]],
  [3, ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]],
  [4, ["2026-12-12", "2026-12-13", "2026-12-15", "2026-12-17"]],
];
type W = ScheduledWorkout & WorkoutSummary;
const id = (week: number, day: number) => `w${week}d${day}`;
function fixture(): W[] {
  return DAYS.flatMap(([week, dates]) =>
    dates.map((date, i) => ({ id: id(week, i + 1), name: `Day ${i + 1}`, order: i + 1, week, date, status: "PLANNED", sessionAt: null, draftAt: null, note: null, history: [], deload: week === 4, estMinutes: 50, exercises: [] }) as W)
  );
}
const set = (list: W[], wid: string, over: Partial<W>) => list.map((w) => (w.id === wid ? { ...w, ...over } : w));
/** What they did: Days 1 and 2 on their days; on 11/23 (evening, New York) week 2's Day 1; on 11/24 week 1's Days 3 and 4; then nothing from the plan. A session for week 3's Day 1 was started on 11/23 and left unfinished. */
function scenario(): W[] {
  let l = fixture();
  l = set(l, id(1, 1), { status: "LOGGED", sessionAt: "2026-11-21T15:00:00.000Z" });
  l = set(l, id(1, 2), { status: "LOGGED", sessionAt: "2026-11-22T15:00:00.000Z" });
  l = set(l, id(2, 1), { status: "LOGGED", sessionAt: "2026-11-24T01:20:00.000Z" }); // 8:20 pm on 11/23 in New York
  l = set(l, id(1, 3), { status: "LOGGED", sessionAt: "2026-11-24T14:00:00.000Z" });
  l = set(l, id(1, 4), { status: "LOGGED", sessionAt: "2026-11-24T16:00:00.000Z" });
  l = set(l, id(3, 1), { draftAt: "2026-11-23T17:00:00.000Z" });
  return l;
}
const overview = (workouts: W[]): PlanOverview => {
  const s = planSchedule(workouts, TODAY, NY);
  return { workouts, startDate: "2026-11-21", nextUp: s.next, totalWeeks: s.totalWeeks, currentWeek: s.currentWeek, weekNotes: [] } as unknown as PlanOverview;
};
const ids = (g: ReturnType<typeof weekGrid>) => g!.cells.map((c) => c.items.map((x) => `${x.workout.id}${x.done ? "✓" : ""}${x.upNext ? "*" : ""}${x.unfinished ? "~" : ""}`).join("+") || "-");

describe("the day rule on the owner's plan (Mon 11/30)", () => {
  const s = planSchedule(scenario(), TODAY, NY);
  it("up next is week 1's Day 5, in week 1, drawn on today", () => {
    expect(s.next?.id).toBe(id(1, 5));
    expect(s.currentWeek).toBe(1);
    expect(s.dayOf.get(id(1, 5))).toBe(TODAY);
    expect(s.shift).toBe(5);
  });
  it("the rest follow with the plan's own gaps: Day 6 on 12/1, the last workout on 12/22 (was 12/17)", () => {
    expect(s.dayOf.get(id(1, 6))).toBe("2026-12-01");
    expect(s.dayOf.get(id(2, 2))).toBe("2026-12-04");
    expect(s.dayOf.get(id(4, 2))).toBe("2026-12-18");
    expect(s.dayOf.get(id(4, 3))).toBe("2026-12-20"); // the plan's one-day gap is kept
    expect(s.dayOf.get(id(4, 4))).toBe("2026-12-22");
  });
  it("logged sessions never move: each is on the day it was done, in New York (01:20 UTC on 11/24 is 11/23)", () => {
    expect(s.dayOf.get(id(2, 1))).toBe("2026-11-23");
    expect(planSchedule(scenario(), TODAY, "UTC").dayOf.get(id(2, 1))).toBe("2026-11-24");
    expect(s.dayOf.get(id(1, 3))).toBe("2026-11-24");
    expect(s.dayOf.get(id(1, 4))).toBe("2026-11-24");
  });
  it("nothing still to do sits on a past day", () => {
    for (const w of scenario()) if (w.status !== "LOGGED") expect(s.dayOf.get(w.id)! >= TODAY).toBe(true);
  });
  it("the unfinished session is shown on 11/23, isn't done and doesn't block up next; its workout keeps its place", () => {
    expect(s.unfinishedOn.get(id(3, 1))).toBe("2026-11-23");
    expect(s.dayOf.get(id(3, 1))).toBe("2026-12-10");
    expect(s.next?.id).toBe(id(1, 5));
  });

  const p = overview(scenario());
  it("the calendar: this week has up next on today and Day 6 tomorrow; last week shows only what was done, and the unfinished one", () => {
    expect(ids(weekGrid(p, "2026-11-30", TODAY, NY))).toEqual([`${id(1, 5)}*`, id(1, 6), "-", "-", id(2, 2), id(2, 3), id(2, 4)]);
    expect(ids(weekGrid(p, "2026-11-23", TODAY, NY))).toEqual([`${id(2, 1)}✓+${id(3, 1)}~`, `${id(1, 3)}✓+${id(1, 4)}✓`, "-", "-", "-", "-", "-"]);
    expect(openingMonday(p, TODAY, NY)).toBe("2026-11-30");
  });
  it("the calendar's Week header, Today's week, the coach's week and the You card agree: week 1", () => {
    expect(calendarWeek(p, mondayOf(TODAY), TODAY, NY)).toEqual({ first: 1, last: 1 });
    expect(p.currentWeek).toBe(1);
    const rows = scenario().map((w) => ({ id: w.id, order: w.order, name: w.name, scheduledDate: new Date(`${w.date}T00:00:00Z`), status: "PLANNED", done: w.status === "LOGGED" }));
    const now = new Date("2026-11-30T15:00:00Z");
    const start = new Date("2026-11-21T00:00:00Z");
    expect(weekCount(start, rows, now)).toEqual({ week: 1, done: 4, planned: 6 });
    expect(weekChips(start, rows, now)?.week).toBe(1);
    const you = summarizePlan(
      { name: "Plan", startDate: start, goalText: null, sourceProgram: { goalTags: null, isTemplate: true }, assignedWorkouts: rows.map((r) => ({ id: r.id, order: r.order, scheduledDate: r.scheduledDate, status: "PLANNED", workoutLog: r.done ? { completedAt: now } : null })) },
      null
    );
    expect(you.week).toBe(1);
  });
  it("a lighter week stays with its workouts, not the shifted dates", () => {
    const g = weekGrid(p, "2026-12-14", TODAY, NY)!;
    const items = g.cells.flatMap((c) => c.items.map((x) => [x.workout.week, x.workout.deload]));
    expect(items).toContainEqual([3, false]); // week 3's Day 6, drawn on 12/15
    expect(items).toContainEqual([4, true]);
  });
});

describe("the day rule: done today, ahead, skipped, off-plan, finished", () => {
  it("a plan workout done today shows done on today; the next one moves to tomorrow and is up next", () => {
    const l = set(scenario(), id(1, 5), { status: "LOGGED", sessionAt: "2026-11-30T15:00:00.000Z" });
    const s = planSchedule(l, TODAY, NY);
    expect(s.doneToday.map((w) => w.id)).toEqual([id(1, 5)]);
    expect(s.next?.id).toBe(id(1, 6));
    expect(s.dayOf.get(id(1, 5))).toBe(TODAY);
    expect(s.dayOf.get(id(1, 6))).toBe("2026-12-01");
    expect(ids(weekGrid(overview(l), "2026-11-30", TODAY, NY)).slice(0, 2)).toEqual([`${id(1, 5)}✓`, `${id(1, 6)}*`]);
    // On schedule (Day 6 dated tomorrow already), done today moves nothing.
    const on = set(fixture(), id(1, 1), { status: "LOGGED", sessionAt: "2026-11-21T15:00:00.000Z" });
    const s2 = planSchedule(on, "2026-11-21", NY);
    expect([s2.shift, s2.dayOf.get(id(1, 2))]).toEqual([0, "2026-11-22"]);
  });
  it("a later workout done today keeps up next and draws it tomorrow; coach weekCount unchanged when that workout is from a later week", () => {
    // Up next is week 1's Day 5 (overdue, so on today). They do week 2's Day 4 instead ("Do a different workout").
    const l = set(scenario(), id(2, 4), { status: "LOGGED", sessionAt: "2026-11-30T15:00:00.000Z" });
    const s = planSchedule(l, TODAY, NY);
    expect(s.doneToday.map((w) => w.id)).toEqual([id(2, 4)]);
    expect(s.next?.id).toBe(id(1, 5)); // the skipped one is still up next
    expect(s.dayOf.get(id(2, 4))).toBe(TODAY); // the one done is on today
    expect(s.dayOf.get(id(1, 5))).toBe("2026-12-01"); // and up next is drawn tomorrow
    expect(s.currentWeek).toBe(1);
    // The coach's count for the week is the same as before: a week 2 workout done doesn't count in week 1.
    const rows = (list: W[]) => list.map((w) => ({ id: w.id, order: w.order, name: w.name, scheduledDate: new Date(`${w.date}T00:00:00Z`), status: "PLANNED", done: w.status === "LOGGED" }));
    const now = new Date("2026-11-30T18:00:00Z");
    const start = new Date("2026-11-21T00:00:00Z");
    expect(weekCount(start, rows(l), now)).toEqual(weekCount(start, rows(scenario()), now));
    expect(weekCount(start, rows(l), now)).toEqual({ week: 1, done: 4, planned: 6 });
    // Nothing was reordered: plan order and the stored dates are as they were.
    expect(l.map((w) => [w.id, w.order, w.date])).toEqual(scenario().map((w) => [w.id, w.order, w.date]));
  });
  it("ahead of the plan: nothing moves earlier, up next and the rest keep the plan's own dates and days off", () => {
    const l = [1, 2, 3, 4, 5].reduce((acc, d) => set(acc, id(1, d), { status: "LOGGED", sessionAt: "2026-11-23T15:00:00.000Z" }), fixture());
    const s = planSchedule(l, "2026-11-24", NY); // Day 6 is dated 11/26
    expect([s.shift, s.dayOf.get(id(1, 6)), s.dayOf.get(id(2, 1))]).toEqual([0, "2026-11-26", "2026-11-28"]);
  });
  it("on schedule with a day off today: up next stays on tomorrow, its own date", () => {
    const l = [1, 2, 3, 4, 5, 6].reduce((acc, d) => set(acc, id(1, d), { status: "LOGGED", sessionAt: `${DAYS[0][1][d - 1]}T15:00:00.000Z` }), fixture());
    const s = planSchedule(l, "2026-11-27", NY); // Friday 11/27 has nothing; week 2's Day 1 is Saturday 11/28
    expect([s.shift, s.dayOf.get(id(2, 1))]).toEqual([0, "2026-11-28"]);
  });
  it("done today, next dated later than tomorrow: it stays on its own date", () => {
    const l = [1, 2, 3, 4, 5, 6].reduce((acc, d) => set(acc, id(1, d), { status: "LOGGED", sessionAt: `${DAYS[0][1][d - 1]}T15:00:00.000Z` }), fixture());
    const s = planSchedule(l, "2026-11-26", NY); // Day 6 done today (Thu 11/26); week 2's Day 1 is Sat 11/28
    expect(s.doneToday.map((w) => w.id)).toEqual([id(1, 6)]);
    expect([s.shift, s.dayOf.get(id(2, 1))]).toEqual([0, "2026-11-28"]);
  });
  it("a plan that starts later starts on its day", () => {
    const s = planSchedule(fixture(), "2026-11-18", NY);
    expect([s.shift, s.dayOf.get(id(1, 1))]).toEqual([0, "2026-11-21"]);
  });
  it("a skipped workout is passed over and not drawn", () => {
    const l = set(scenario(), id(1, 5), { status: "SKIPPED" });
    const s = planSchedule(l, TODAY, NY);
    expect(s.next?.id).toBe(id(1, 6));
    expect(s.dayOf.get(id(1, 6))).toBe(TODAY);
    expect(s.dayOf.has(id(1, 5))).toBe(false);
  });
  it("sessions that are no plan workout never move anything: one done today leaves up next on today", () => {
    const p = overview(scenario());
    const g = weekGrid(p, "2026-11-30", TODAY, NY, [{ id: "walk", day: TODAY, title: "Walk", href: null, minutes: 30, sets: 0 }])!;
    expect(g.cells[0].upNext).toBe(true);
    expect(g.cells[0].extras.map((x) => x.id)).toEqual(["walk"]);
  });
  it("an unfinished session started today on up next is one card on today: up next and unfinished", () => {
    const l = set(scenario(), id(1, 5), { draftAt: "2026-11-30T14:00:00.000Z" });
    expect(ids(weekGrid(overview(l), "2026-11-30", TODAY, NY))[0]).toBe(`${id(1, 5)}*~`);
  });
  it("a finished plan: nothing moves, no up next, the last week", () => {
    const l = fixture().map((w) => ({ ...w, status: "LOGGED", sessionAt: `${w.date}T15:00:00.000Z` }));
    const s = planSchedule(l, TODAY, NY);
    expect([s.next, s.shift, s.currentWeek]).toEqual([null, 0, 4]);
    expect(s.dayOf.get(id(4, 4))).toBe("2026-12-17");
  });
});

describe("in progress: an unfinished session started today (Resume)", () => {
  it("started today on up next: it is in progress", () => {
    const l = set(scenario(), id(1, 5), { draftAt: "2026-11-30T14:00:00.000Z", startedAt: "2026-11-30T14:00:00.000Z" });
    expect(planSchedule(l, TODAY, NY).inProgress?.id).toBe(id(1, 5));
  });
  it("out of plan order: a later workout started today is in progress, and up next stays where it was", () => {
    const l = set(scenario(), id(2, 4), { draftAt: "2026-11-30T15:00:00.000Z", startedAt: "2026-11-30T15:00:00.000Z" });
    const s = planSchedule(l, TODAY, NY);
    expect(s.inProgress?.id).toBe(id(2, 4));
    expect(s.next?.id).toBe(id(1, 5));
  });
  it("a stale draft from an earlier day (the 11/23 one) is unfinished, never in progress", () => {
    const l = set(scenario(), id(3, 1), { startedAt: "2026-11-23T17:00:00.000Z" });
    const s = planSchedule(l, TODAY, NY);
    expect(s.inProgress).toBeNull();
    expect(s.unfinishedOn.get(id(3, 1))).toBe("2026-11-23");
  });
  it("the day is the athlete's: 23:30 in New York is still today there (04:30 UTC the next day)", () => {
    const late = "2026-12-01T04:30:00.000Z"; // 23:30 on Mon 11/30 in New York
    const l = set(scenario(), id(1, 5), { startedAt: late });
    expect(planSchedule(l, TODAY, NY).inProgress?.id).toBe(id(1, 5));
    // In UTC it is already Tuesday: not today's.
    expect(planSchedule(l, TODAY, "UTC").inProgress).toBeNull();
    // And yesterday at 23:30 in New York is not today.
    expect(startedToday("2026-11-30T04:30:00.000Z", TODAY, NY)).toBe(false);
    expect(startedToday(late, TODAY, NY)).toBe(true);
  });
  it("a finished or skipped workout is never in progress; two started today, the later one", () => {
    const at = "2026-11-30T14:00:00.000Z";
    expect(planSchedule(set(scenario(), id(1, 5), { startedAt: at, status: "LOGGED", sessionAt: at }), TODAY, NY).inProgress).toBeNull();
    expect(planSchedule(set(scenario(), id(1, 5), { startedAt: at, status: "SKIPPED" }), TODAY, NY).inProgress).toBeNull();
    let l = set(scenario(), id(1, 5), { startedAt: at });
    l = set(l, id(2, 2), { startedAt: "2026-11-30T16:00:00.000Z" });
    expect(planSchedule(l, TODAY, NY).inProgress?.id).toBe(id(2, 2));
  });
  it("no start, no junk: nothing in progress", () => {
    expect(planSchedule(scenario(), TODAY, NY).inProgress).toBeNull();
    expect(startedToday("not a date", TODAY, NY)).toBe(false);
    expect(startedToday(null, TODAY, NY)).toBe(false);
  });
  it("Today's card follows it: Resume for the workout in progress, Up next after one done today, else Start", () => {
    const today = readFileSync(new URL("../../components/athlete/TodayScreen.tsx", import.meta.url), "utf8");
    expect(today).toContain("const inProgress = schedule?.inProgress ?? null;");
    expect(today).toContain('const heroState = inProgress ? "resume" : doneToday.length > 0 ? "upNext" : "start";');
    expect(today).toContain("startedAt={inProgress?.startedAt ?? null}");
    // + Log's Continue and opening the app use the same rule on the server.
    const inProg = readFileSync(new URL("../sessions/in-progress.ts", import.meta.url), "utf8");
    expect(inProg).toContain("startedToday(startedAtOf(r), today, timeZone)");
    // + Log offers today's session first, then (as before) the newest unfinished one from any day; opening the app never does.
    const log = readFileSync(new URL("../actions/athlete.ts", import.meta.url), "utf8");
    const fn = log.slice(log.indexOf("export async function logOptions"), log.indexOf("export async function offPlanSessionsBetween"));
    expect(fn.indexOf("await sessionInProgress(clientId,")).toBeGreaterThan(-1);
    expect(fn.indexOf("await sessionInProgress(clientId,")).toBeLessThan(fn.indexOf("prisma.workoutLog.findFirst"));
    expect(fn).toContain('where: { clientId, completedAt: null, assignedWorkoutId: { not: null }, sets: { some: {} }, assignedWorkout: { status: { not: "SKIPPED" } } },');
    const launch = readFileSync(new URL("../sessions/launch.ts", import.meta.url), "utf8");
    expect(launch).toContain("await sessionInProgress(clientId, timeZone, now)");
    expect(launch).not.toContain("prisma.workoutLog");
  });
});

describe("every screen goes through the day rule", () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  const callers: Array<[string, string]> = [
    ["./overview.ts", "planSchedule("],
    ["./week-grid.ts", "planSchedule("],
    ["./summary.ts", "planSchedule("],
    ["../coach/week.ts", "planSchedule("],
    ["../mcp/tools/programs.ts", "planSchedule("],
    ["../../components/athlete/TodayScreen.tsx", "planSchedule("],
    // "Do a different workout": its choices and their days come from the rule's own result.
    ["../../components/athlete/TodayScreen.tsx", "switchChoices(plan.workouts, schedule)"],
    ["./switch.ts", "schedule.dayOf.get(w.id)"],
    ["./switch.ts", "w.id !== schedule.next?.id"],
    ["../../components/athlete/PlanWeek.tsx", "calendarWeek(plan, monday, today, timeZone)"],
    ["../../components/athlete/PlanWeek.tsx", "openingMonday(plan, today, timeZone, offPlan)"],
  ];
  it.each(callers)("%s uses it (%s)", (file, call) => expect(src(file)).toContain(call));
  it("nothing picks up next or the week another way", () => {
    for (const [file] of callers) {
      expect(src(file)).not.toContain("nextInPlan");
      expect(src(file)).not.toContain("planWeekOf");
    }
    // The coach's week is no longer the calendar week of now.
    expect(src("../coach/week.ts")).not.toContain("weekOf(now");
    // Today's header, week count and week note read the rule's week.
    const today = src("../../components/athlete/TodayScreen.tsx");
    expect(today).not.toContain("plan.currentWeek");
    expect(today).toContain("noteForWeek(plan.weekNotes, currentWeek)");
  });
});
