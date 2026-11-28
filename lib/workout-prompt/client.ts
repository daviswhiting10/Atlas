/** The box's call to the AI route: POST /api/sessions/from-prompt { prompt, timezone } -> ParseResult. Saves nothing (2 to 5 s). */
import type { ParseResult } from "./types";

export async function parseWorkoutPrompt(prompt: string): Promise<ParseResult> {
  const res = await fetch("/api/sessions/from-prompt", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  });
  const body = (await res.json().catch(() => null)) as ParseResult | null;
  if (body && typeof body === "object" && "ok" in body) return body;
  return { ok: false, error: res.status === 429 ? "Too many tries. Wait a moment." : "Couldn't build that. Try again, or log it by hand." };
}
