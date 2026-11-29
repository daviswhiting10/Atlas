import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { athleteIdentity } from "@/lib/athlete/identity";
import { isGuestEmail } from "@/lib/guest-rules";
import { PROMPT_MAX, parseWorkoutPrompt } from "@/lib/workout-prompt/parse";
import type { ParseResult } from "@/lib/workout-prompt/types";
import { AICapError } from "@/lib/coach/self-serve-rules";

const Body = z.object({ prompt: z.string().max(PROMPT_MAX * 2), timezone: z.string().max(64).optional() });

/**
 * "What did you do?" on Today: the words → a workout to confirm (exercises matched for this person, sets in lb).
 * Saves nothing; Start logging saves it (lib/actions/prompt-log). The athlete's own training only.
 */
export async function POST(req: Request) {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) return NextResponse.json<ParseResult>({ ok: false, error: "Sign in first." }, { status: 401 });
  // A guest gets the rest of the app; the AI read costs money, as file reading does (Today keeps guests to the plain log).
  if (user.email && isGuestEmail(user.email)) return NextResponse.json<ParseResult>({ ok: false, error: "Save your account to log by describing it." }, { status: 403 });
  const identity = await athleteIdentity(user);
  if (!identity) return NextResponse.json<ParseResult>({ ok: false, error: "Sign in first." }, { status: 401 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json<ParseResult>({ ok: false, error: "Say what you did." }, { status: 400 });
  try {
    const result = await parseWorkoutPrompt(body.data.prompt, { id: identity.clientId, workspaceId: identity.workspaceId }, user.id);
    return NextResponse.json<ParseResult>(result, { status: result.ok ? 200 : 422 });
  } catch (err) {
    if (err instanceof AICapError) return NextResponse.json<ParseResult>({ ok: false, error: err.message }, { status: err.status });
    console.error("[from-prompt]", err instanceof Error ? err.message : err);
    return NextResponse.json<ParseResult>({ ok: false, error: "That didn't go through. Try again, or use Log another workout." }, { status: 502 });
  }
}
