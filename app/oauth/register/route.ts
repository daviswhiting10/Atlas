import { noStore } from "@/lib/oauth/http";
import { registerClient } from "@/lib/oauth/server";
import { POLICIES, ipFrom, record, throttleKey, waitFor } from "@/lib/auth/throttle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Dynamic client registration (RFC 7591): how Claude and ChatGPT get a client_id. Open, and limited per connection. */
export async function POST(req: Request) {
  const key = throttleKey("oauthRegisterIp", ipFrom(req.headers));
  if ((await waitFor(key)) > 0) return noStore({ error: "slow_down", error_description: "Too many registrations from this connection. Try again later." }, 429);
  await record(key, POLICIES.oauthRegisterIp);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return noStore({ error: "invalid_client_metadata", error_description: "The body must be JSON." }, 400);
  }
  const res = await registerClient(body);
  if ("error" in res) return noStore({ error: res.error, error_description: res.error_description }, res.status);
  return noStore(res, 201);
}
