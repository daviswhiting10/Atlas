/**
 * Give a real coach one sample client ("Sample Client": no email, no login) with a plan and four weeks of finished
 * sessions up to yesterday, so their dashboard and first block report aren't empty. lib/coach/sample-client.ts.
 *
 *   COACH_EMAIL=<email> npx tsx scripts/coach-sample/seed-coach-sample.ts                       # DATABASE_URL, else .env.local
 *   COACH_EMAIL=<email> ALLOW_PROD=1 npx tsx scripts/coach-sample/seed-coach-sample.ts --prod   # production (.env.prod-db.local)
 *
 * The email comes from the environment, never the command line or this file (the repository is public). Refuses an
 * account that isn't a TRAINER, a guest, a shared workspace, a second run, and production unless ALLOW_PROD=1.
 * Prints counts and masked ids only.
 */
import { config } from "dotenv";

process.env.TZ = "UTC"; // plan days are the server's midnights, and the server runs in UTC

function fail(msg: string): never {
  console.error(`seed-coach-sample: ${msg}`);
  process.exit(1);
}

const mask = (id: string) => (id.length > 8 ? `${id.slice(0, 4)}…${id.slice(-4)}` : "…");

async function main() {
  const email = process.env.COACH_EMAIL?.trim();
  if (!email) fail("set COACH_EMAIL");
  if (process.argv.includes("--prod")) {
    const env: Record<string, string> = {};
    config({ path: ".env.prod-db.local", processEnv: env, quiet: true });
    if (!env.PROD_DATABASE_URL) fail("--prod needs PROD_DATABASE_URL in .env.prod-db.local");
    process.env.DATABASE_URL = env.PROD_DATABASE_URL;
    process.env.PROD_DATABASE_URL = env.PROD_DATABASE_URL;
  }
  config({ path: ".env.local", quiet: true }); // without overriding DATABASE_URL when it's set
  if (!process.env.PROD_DATABASE_URL) config({ path: ".env.prod-db.local", quiet: true }); // so a prod URL passed as DATABASE_URL is recognised
  const { isProductionDatabase } = await import("../../lib/db/production");
  const prod = isProductionDatabase(process.env.DATABASE_URL);
  if (prod && process.env.ALLOW_PROD !== "1") fail("refusing production without ALLOW_PROD=1");

  const { prisma } = await import("../../lib/db/client");
  const { addSampleClient } = await import("../../lib/coach/sample-client");
  const result = await addSampleClient(email);
  if (!result.ok) fail(`refused: ${result.reason}`);

  const [plans, workouts, sessions, sets] = await Promise.all([
    prisma.programAssignment.count({ where: { clientId: result.clientId } }),
    prisma.assignedWorkout.count({ where: { programAssignmentId: result.assignmentId } }),
    prisma.workoutLog.count({ where: { clientId: result.clientId, completedAt: { not: null } } }),
    prisma.setLog.count({ where: { workoutLog: { clientId: result.clientId } } }),
  ]);
  const last = await prisma.workoutLog.findFirst({ where: { clientId: result.clientId }, orderBy: { date: "desc" }, select: { date: true } });
  console.log(`seed-coach-sample: ${prod ? "PRODUCTION" : "not production"}`);
  console.log(`  workspace ${mask(result.workspaceId)}, client ${mask(result.clientId)}, plan ${mask(result.assignmentId)}`);
  console.log(`  plans ${plans}, plan workouts ${workouts}, finished sessions ${sessions}, sets ${sets}, last session ${last?.date.toISOString().slice(0, 10) ?? "none"}`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
);
