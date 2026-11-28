import { metadata } from "@/lib/oauth/http";
import { protectedResourceMetadata, publicOrigin } from "@/lib/oauth/policy";

export const dynamic = "force-dynamic";

/** Protected resource metadata (RFC 9728) at the root, the fallback clients try second. Same document as /api/mcp's. */
export function GET(req: Request) {
  return metadata(protectedResourceMetadata(publicOrigin(req.url)));
}
