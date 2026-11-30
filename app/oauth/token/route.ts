import { noStore } from "@/lib/oauth/http";
import { publicOrigin } from "@/lib/oauth/policy";
import { exchangeCode, refresh, tokenFields } from "@/lib/oauth/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The token endpoint: authorization_code (with PKCE) and refresh_token (rotated). Public clients name themselves with
 * client_id in the body; one that sends it as HTTP Basic with an empty secret is read the same way.
 */
export async function POST(req: Request) {
  const f = tokenFields(req.headers.get("content-type"), await req.text());
  const basic = req.headers.get("authorization")?.match(/^Basic\s+(\S+)$/i);
  if (basic && !f.client_id) {
    const decoded = Buffer.from(basic[1], "base64").toString("utf8");
    const at = decoded.indexOf(":");
    try {
      f.client_id = decodeURIComponent(at >= 0 ? decoded.slice(0, at) : decoded);
    } catch {
      // Not a client id: left unset, so the grant is refused below.
    }
  }

  const origin = publicOrigin(req.url);
  const res =
    f.grant_type === "authorization_code" ? await exchangeCode(f, origin)
    : f.grant_type === "refresh_token" ? await refresh(f, origin)
    : { error: "unsupported_grant_type", error_description: "Use authorization_code or refresh_token.", status: 400 as const };
  if ("error" in res) return noStore({ error: res.error, error_description: res.error_description }, res.status);
  return noStore(res);
}
