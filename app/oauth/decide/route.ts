import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { GUEST_EMAIL_DOMAIN } from "@/lib/auth/route-policy";
import { callerForUser } from "@/lib/mcp/caller";
import { clientRedirect, issuerFor, publicOrigin } from "@/lib/oauth/policy";
import { AUTHORIZE_KEYS, checkAuthorize, issueCode, type AuthorizeParams } from "@/lib/oauth/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const page = (status: number, text: string) => new NextResponse(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/**
 * The consent screen's Allow / Deny. Only from Atlas's own page (the Origin must be this site, so another site can't
 * submit it for a signed-in visitor), only signed in, and the whole request is checked again before a code is made.
 */
export async function POST(req: Request) {
  const site = publicOrigin(req.url);
  const from = req.headers.get("origin");
  if (!from || (from !== site && from !== new URL(req.url).origin)) return page(403, "This form only works from Atlas.");

  const user = (await auth())?.user;
  if (!user?.id || (user.email ?? "").endsWith(`@${GUEST_EMAIL_DOMAIN}`) || !(await callerForUser(user.id))) return page(401, "Sign in to Atlas, then connect again from the app.");

  const form = await req.formData();
  const params: AuthorizeParams = {};
  for (const k of AUTHORIZE_KEYS) {
    const v = form.get(k);
    if (typeof v === "string") params[k] = v;
  }
  const check = await checkAuthorize(params, site);
  if (check.kind === "fatal") return page(400, check.message);
  const iss = issuerFor(site);
  if (check.kind === "error") return NextResponse.redirect(clientRedirect(check.redirectUri, { error: check.error, error_description: check.description, state: check.state }, iss), 303);
  if (form.get("decision") !== "allow") return NextResponse.redirect(clientRedirect(check.redirectUri, { error: "access_denied", error_description: "The person said no.", state: check.state }, iss), 303);

  const code = await issueCode(user.id, check);
  return NextResponse.redirect(clientRedirect(check.redirectUri, { code, state: check.state }, iss), 303);
}
