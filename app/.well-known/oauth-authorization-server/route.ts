import { metadata } from "@/lib/oauth/http";
import { authorizationServerMetadata, publicOrigin } from "@/lib/oauth/policy";

export const dynamic = "force-dynamic";

/** Authorization server metadata (RFC 8414). The issuer is the origin, so this is the only well-known URL clients try. */
export function GET(req: Request) {
  return metadata(authorizationServerMetadata(publicOrigin(req.url)));
}
