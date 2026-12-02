import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { safeTimeZone } from "@/lib/athlete/sessions";
import { TZ_COOKIE } from "@/lib/athlete/data";
import { launchPath } from "@/lib/sessions/launch";
import { homeFor } from "@/lib/auth/route-policy";

export const dynamic = "force-dynamic";

/**
 * Opening the app: a signed-in "/" is sent here (lib/auth/route-policy). A plan session started today and not finished
 * goes straight back into its logger; anything else goes home. A redirect, so the back stack holds only where it lands.
 */
export async function GET(req: NextRequest) {
  const session = await auth();
  const user = session?.user as Parameters<typeof launchPath>[0] | undefined;
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  const to = await launchPath(user, safeTimeZone(req.cookies.get(TZ_COOKIE)?.value)).catch((err: unknown) => {
    console.error("[launch]", err);
    return null;
  });
  const res = NextResponse.redirect(new URL(to ?? homeFor(user.role ?? "TRAINER"), req.url), 303);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
