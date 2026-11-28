/** Small HTTP helpers shared by the OAuth routes. */

import { NextResponse } from "next/server";

/** JSON that no cache may keep (RFC 6749 section 5.1: token responses carry Cache-Control: no-store). */
export function noStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", Pragma: "no-cache" } });
}

/** Public metadata: cacheable for a few minutes. */
export function metadata(body: unknown): NextResponse {
  return NextResponse.json(body, { headers: { "Cache-Control": "public, max-age=300" } });
}
