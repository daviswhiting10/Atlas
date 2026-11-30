import { metadata } from "@/lib/oauth/http";
import { protectedResourceMetadata, publicOrigin } from "@/lib/oauth/policy";

export const dynamic = "force-dynamic";

/** Protected resource metadata for /api/mcp (RFC 9728, path inserted): the URL /api/mcp's 401 points at. */
export function GET(req: Request) {
  return metadata(protectedResourceMetadata(publicOrigin(req.url)));
}
