/**
 * OAuth for /api/mcp end to end through the real routes (register, decide, token, /api/mcp), on the LOCAL database only:
 *   scripts/local-db.sh run env ATLAS_DB_TEST=1 npx vitest run lib/oauth/oauth.db.test.ts
 * Codes and tokens are generated here and never printed.
 */
import { createHash, randomBytes } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => {
  // The origin comes from each request here, as it does locally without AUTH_URL.
  delete process.env.AUTH_URL;
  delete process.env.NEXTAUTH_URL;
  return { user: null as null | Record<string, unknown> };
});
vi.mock("@/lib/auth", () => ({ auth: async () => (current.user ? { user: current.user } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: () => new Headers(), cookies: () => ({ get: () => undefined }) }));

const RUN = !!process.env.ATLAS_DB_TEST && /@(localhost|127\.0\.0\.1):/.test(process.env.DATABASE_URL ?? "");
const SITE = "http://localhost";
const CB = "https://claude.ai/api/mcp/auth_callback";

type Person = { user: string; client: string | null; email: string };

describe.skipIf(!RUN)("OAuth for MCP (local database)", () => {
  let prisma: typeof import("@/lib/db/client").prisma;
  let ws = "";
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const P = {} as Record<"coach" | "athlete" | "other", Person>;
  const clientIds: string[] = [];

  const signIn = async (p: Person | null) => {
    if (!p) return void (current.user = null);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: p.user }, select: { id: true, role: true, workspaceId: true, email: true } });
    current.user = { id: u.id, role: u.role, workspaceId: u.workspaceId ?? undefined, email: u.email };
  };

  const pkce = () => {
    const verifier = randomBytes(32).toString("base64url");
    return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
  };

  async function register(body: unknown = { client_name: "Claude", redirect_uris: [CB] }) {
    const { POST } = await import("@/app/oauth/register/route");
    const res = await POST(new Request(`${SITE}/oauth/register`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.${tag}` }, body: JSON.stringify(body) }));
    const json = await res.json();
    if (json.client_id) clientIds.push(json.client_id);
    return { status: res.status, json };
  }

  /** Allow (or Deny) on the consent screen, as a signed-in person; returns the redirect back to the app. */
  async function decide(p: Person | null, fields: Record<string, string>, origin: string | null = SITE) {
    await signIn(p);
    const { POST } = await import("@/app/oauth/decide/route");
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (origin) headers.origin = origin;
    const res = await POST(new Request(`${SITE}/oauth/decide`, { method: "POST", headers, body: new URLSearchParams({ decision: "allow", ...fields }).toString() }));
    current.user = null;
    const loc = res.headers.get("location");
    return { status: res.status, to: loc ? new URL(loc) : null };
  }

  async function token(fields: Record<string, string>) {
    const { POST } = await import("@/app/oauth/token/route");
    const res = await POST(new Request(`${SITE}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() }));
    return { status: res.status, json: await res.json(), cache: res.headers.get("cache-control") };
  }

  async function mcp(bearer: string | null, method: string, params: unknown, url = `${SITE}/api/mcp`) {
    const { POST } = await import("@/app/api/mcp/route");
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };
    if (bearer !== null) headers.authorization = `Bearer ${bearer}`;
    const res = await POST(new Request(url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
    const text = await res.text();
    const json = text.trim().startsWith("{") ? JSON.parse(text) : JSON.parse(text.split("\n").find((l) => l.startsWith("data:"))!.slice(5));
    return { status: res.status, json, challenge: res.headers.get("www-authenticate") };
  }

  /** The whole flow for one person: register, Allow, exchange. */
  async function connect(p: Person, name = "Claude") {
    const c = (await register({ client_name: name, redirect_uris: [CB] })).json.client_id as string;
    const { verifier, challenge } = pkce();
    const back = await decide(p, { response_type: "code", client_id: c, redirect_uri: CB, code_challenge: challenge, code_challenge_method: "S256", state: "st", resource: `${SITE}/api/mcp` });
    const code = back.to!.searchParams.get("code")!;
    const t = await token({ grant_type: "authorization_code", code, client_id: c, redirect_uri: CB, code_verifier: verifier, resource: `${SITE}/api/mcp` });
    return { clientId: c, code, verifier, ...t.json } as { clientId: string; code: string; verifier: string; access_token: string; refresh_token: string; expires_in: number };
  }

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db/client"));
    ws = (await prisma.workspace.create({ data: { name: `mcp oauth ${tag}` }, select: { id: true } })).id;
    const person = async (key: keyof typeof P, role: "TRAINER" | "CLIENT", name?: string) => {
      const email = `${tag}-${key}@example.test`;
      const user = await prisma.user.create({ data: { email, role, workspaceId: ws }, select: { id: true } });
      const client = name ? (await prisma.clientProfile.create({ data: { workspaceId: ws, userId: user.id, fullName: name, status: "ACTIVE", goalTargets: { athlete: { demo: false } } }, select: { id: true } })).id : null;
      P[key] = { user: user.id, client, email };
    };
    await person("coach", "TRAINER");
    await person("athlete", "CLIENT", "Avery Self");
    await person("other", "CLIENT", "Casey Other");
  }, 60_000);

  afterAll(async () => {
    if (!ws) return;
    for (const p of Object.values(P)) await prisma.user.update({ where: { id: p.user }, data: { email: `${tag}-${p.user}@guest.atlas.app` } });
    const { deleteGuestWorkspace } = await import("@/lib/guest-cleanup");
    await deleteGuestWorkspace(ws, { ttlMs: 0, includeAthletes: true }).catch((e) => console.error("cleanup failed", e));
    await prisma.oAuthClient.deleteMany({ where: { id: { in: clientIds } } });
    expect(await prisma.mcpToken.count({ where: { userId: { in: Object.values(P).map((p) => p.user) } } })).toBe(0);
    expect(await prisma.oAuthCode.count({ where: { userId: { in: Object.values(P).map((p) => p.user) } } })).toBe(0);
  }, 60_000);

  describe("registration", () => {
    it("gives a public client its id; refuses a redirect that isn't https or loopback", async () => {
      const ok = await register({ client_name: "Claude", redirect_uris: [CB], token_endpoint_auth_method: "client_secret_basic", grant_types: ["authorization_code", "refresh_token"] });
      expect(ok.status).toBe(201);
      expect(ok.json).toMatchObject({ client_id: expect.any(String), client_name: "Claude", redirect_uris: [CB], token_endpoint_auth_method: "none" });
      expect(ok.json).not.toHaveProperty("client_secret");
      expect((await register({ redirect_uris: ["http://evil.example/cb"] })).json.error).toBe("invalid_redirect_uri");
      expect((await register({ redirect_uris: [] })).json.error).toBe("invalid_client_metadata");
      expect((await register({ redirect_uris: [CB], grant_types: ["client_credentials"] })).json.error).toBe("invalid_client_metadata");
      expect((await register({ redirect_uris: [CB] })).json.client_name).toBe("An AI app");
    });
  });

  describe("authorization", () => {
    it("an unknown client or an unregistered redirect URI is never redirected to", async () => {
      const { checkAuthorize } = await import("./server");
      const c = (await register()).json.client_id;
      const { challenge } = pkce();
      const base = { response_type: "code", client_id: c, redirect_uri: CB, code_challenge: challenge, code_challenge_method: "S256" };
      expect((await checkAuthorize({ ...base, client_id: "nope" }, SITE)).kind).toBe("fatal");
      expect((await checkAuthorize({ ...base, redirect_uri: "https://evil.example/cb" }, SITE)).kind).toBe("fatal");
      expect((await checkAuthorize({ ...base, redirect_uri: CB + "/" }, SITE)).kind).toBe("fatal");
      // Through the decide route too: a 400 page, no Location.
      const r = await decide(P.athlete, { ...base, redirect_uri: "https://evil.example/cb" });
      expect(r).toEqual({ status: 400, to: null });
    });

    it("PKCE S256 is required, the resource must be this server's; errors go back to the app with state and iss", async () => {
      const { checkAuthorize } = await import("./server");
      const c = (await register()).json.client_id;
      const { challenge } = pkce();
      const base = { response_type: "code", client_id: c, redirect_uri: CB, code_challenge: challenge, code_challenge_method: "S256", state: "s1" };
      expect(await checkAuthorize({ ...base, code_challenge: undefined }, SITE)).toMatchObject({ kind: "error", error: "invalid_request", state: "s1" });
      expect(await checkAuthorize({ ...base, code_challenge_method: "plain" }, SITE)).toMatchObject({ kind: "error", error: "invalid_request" });
      expect(await checkAuthorize({ ...base, code_challenge_method: undefined }, SITE)).toMatchObject({ kind: "error", error: "invalid_request" });
      expect(await checkAuthorize({ ...base, response_type: "token" }, SITE)).toMatchObject({ kind: "error", error: "unsupported_response_type" });
      expect(await checkAuthorize({ ...base, resource: "https://evil.example/api/mcp" }, SITE)).toMatchObject({ kind: "error", error: "invalid_target" });
      const back = await decide(P.athlete, { ...base, code_challenge_method: "plain" });
      expect(back.status).toBe(303);
      expect(Object.fromEntries(back.to!.searchParams)).toMatchObject({ error: "invalid_request", state: "s1", iss: SITE });
    });

    it("Deny sends access_denied; a post from another site or a signed-out visitor makes no code", async () => {
      const c = (await register()).json.client_id;
      const { challenge } = pkce();
      const f = { response_type: "code", client_id: c, redirect_uri: CB, code_challenge: challenge, code_challenge_method: "S256", state: "s2" };
      const denied = await decide(P.athlete, { ...f, decision: "deny" });
      expect(Object.fromEntries(denied.to!.searchParams)).toEqual({ error: "access_denied", error_description: expect.any(String), state: "s2", iss: SITE });
      expect((await decide(P.athlete, f, "https://evil.example")).status).toBe(403);
      expect((await decide(P.athlete, f, null)).status).toBe(403);
      expect((await decide(null, f)).status).toBe(401);
      expect(await prisma.oAuthCode.count({ where: { clientId: c } })).toBe(0);
    });

    it("a loopback redirect matches on any port (Claude Code)", async () => {
      const c = (await register({ client_name: "Claude Code", redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"] })).json.client_id;
      const { verifier, challenge } = pkce();
      const cb = "http://localhost:53682/callback";
      const back = await decide(P.athlete, { response_type: "code", client_id: c, redirect_uri: cb, code_challenge: challenge, code_challenge_method: "S256" });
      expect(back.to!.origin + back.to!.pathname).toBe(cb);
      const t = await token({ grant_type: "authorization_code", code: back.to!.searchParams.get("code")!, client_id: c, redirect_uri: cb, code_verifier: verifier });
      expect(t.status).toBe(200);
    });
  });

  describe("the code", () => {
    async function freshCode() {
      const c = (await register()).json.client_id as string;
      const { verifier, challenge } = pkce();
      const back = await decide(P.athlete, { response_type: "code", client_id: c, redirect_uri: CB, code_challenge: challenge, code_challenge_method: "S256" });
      return { c, verifier, code: back.to!.searchParams.get("code")! };
    }

    it("is stored as a hash, and a wrong verifier, redirect URI, client or resource is refused without spending it", async () => {
      const { hashToken } = await import("@/lib/mcp/token");
      const { c, verifier, code } = await freshCode();
      const row = await prisma.oAuthCode.findUniqueOrThrow({ where: { codeHash: hashToken(code) } });
      expect(JSON.stringify(row)).not.toContain(code);
      const ok = { grant_type: "authorization_code", code, client_id: c, redirect_uri: CB, code_verifier: verifier };
      expect((await token({ ...ok, code_verifier: pkce().verifier })).json.error).toBe("invalid_grant");
      expect((await token({ ...ok, code_verifier: "" })).json.error).toBe("invalid_grant");
      expect((await token({ ...ok, redirect_uri: "https://claude.ai/other" })).json.error).toBe("invalid_grant");
      expect((await token({ ...ok, client_id: (await register()).json.client_id })).json.error).toBe("invalid_grant");
      expect((await token({ ...ok, resource: "https://evil.example/api/mcp" })).json.error).toBe("invalid_target");
      const good = await token(ok);
      expect(good.status).toBe(200);
      expect(good.cache).toBe("no-store");
      expect(good.json).toEqual({ access_token: expect.stringMatching(/^atlas_oat_/), token_type: "Bearer", expires_in: 3600, refresh_token: expect.stringMatching(/^atlas_ort_/) });
    });

    it("works once: a second use is refused and ends the connection the first one made", async () => {
      const { c, verifier, code } = await freshCode();
      const f = { grant_type: "authorization_code", code, client_id: c, redirect_uri: CB, code_verifier: verifier };
      const first = await token(f);
      expect((await mcp(first.json.access_token, "tools/list", {})).status).toBe(200);
      const again = await token(f);
      expect(again).toMatchObject({ status: 400, json: { error: "invalid_grant" } });
      expect((await mcp(first.json.access_token, "tools/list", {})).status).toBe(401);
      expect((await token({ grant_type: "refresh_token", refresh_token: first.json.refresh_token, client_id: c })).json.error).toBe("invalid_grant");
    });

    it("expires after five minutes", async () => {
      const { exchangeCode } = await import("./server");
      const { c, verifier, code } = await freshCode();
      const later = new Date(Date.now() + 5 * 60_000 + 1000);
      expect(await exchangeCode({ code, client_id: c, redirect_uri: CB, code_verifier: verifier }, SITE, later)).toMatchObject({ error: "invalid_grant" });
    });
  });

  describe("tokens on /api/mcp", () => {
    it("an access token acts as its person exactly like a personal token: same caller, audit names the connection", async () => {
      const { resolveTokenCaller } = await import("@/lib/mcp/token");
      const t = await connect(P.athlete);
      const row = await prisma.mcpToken.findFirstOrThrow({ where: { clientId: t.clientId } });
      expect(row).toMatchObject({ userId: P.athlete.user, name: "Claude", resource: `${SITE}/api/mcp` });
      expect(JSON.stringify(row)).not.toContain(t.access_token);
      expect(JSON.stringify(row)).not.toContain(t.refresh_token);
      expect((await resolveTokenCaller(t.access_token, new Date(), `${SITE}/api/mcp`))?.caller).toEqual({ userId: P.athlete.user, role: "CLIENT", workspaceId: ws, clientProfileId: P.athlete.client });

      const listed = await mcp(t.access_token, "tools/list", {});
      expect(listed.status).toBe(200);
      const tools = listed.json.result.tools as Array<{ name: string; inputSchema: unknown; annotations?: { readOnlyHint?: boolean } }>;
      expect(tools.map((x) => x.name)).toContain("log_off_plan_workout");
      // The minor flag is never something an AI can set.
      expect(JSON.stringify(tools.map((x) => x.inputSchema))).not.toMatch(/isMinor|isYouth/);

      const read = await mcp(t.access_token, "tools/call", { name: "get_active_program", arguments: {} });
      expect(read.json.result.isError).toBeFalsy();
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: ws, actorUserId: P.athlete.user, tool: "get_active_program" }, orderBy: { createdAt: "desc" } });
      expect(audit).toMatchObject({ tokenId: row.id, outcome: "ok", transport: "http", clientId: P.athlete.client });
    });

    it("a CLIENT's token naming another client gets 404", async () => {
      const t = await connect(P.athlete);
      for (const tool of ["get_active_program", "get_workout_history"]) {
        const r = await mcp(t.access_token, "tools/call", { name: tool, arguments: { clientId: P.other.client } });
        expect(r.json.result.isError).toBe(true);
        expect(r.json.result.content[0].text).toBe("404 not found: Not found.");
      }
    });

    it("the write limit applies: over it, a write is refused and nothing is written", async () => {
      const { throttleKey } = await import("@/lib/auth/throttle");
      const t = await connect(P.other);
      const key = throttleKey("mcpWriteUser", P.other.user);
      await prisma.authThrottle.upsert({ where: { key }, create: { key, count: 300, windowStart: new Date(), blockedUntil: new Date(Date.now() + 3_600_000) }, update: { blockedUntil: new Date(Date.now() + 3_600_000) } });
      const before = await prisma.workoutLog.count({ where: { clientId: P.other.client! } });
      const r = await mcp(t.access_token, "tools/call", { name: "log_off_plan_workout", arguments: { cardio: { activity: "run", minutes: 20 } } });
      expect(r.json.result.isError).toBe(true);
      expect(r.json.result.content[0].text).toMatch(/Too many changes/);
      expect(await prisma.workoutLog.count({ where: { clientId: P.other.client! } })).toBe(before);
      // Reads aren't counted. (No successful write here: it changed counts that programs/dedupe.db.test.ts reads in
      // parallel. The e2e run logs one through OAuth.)
      expect((await mcp(t.access_token, "tools/call", { name: "get_active_program", arguments: {} })).json.result.isError).toBeFalsy();
      await prisma.authThrottle.deleteMany({ where: { key } });
    });

    it("audience: the token works only at the /api/mcp it was issued for", async () => {
      const t = await connect(P.athlete);
      const elsewhere = await mcp(t.access_token, "tools/list", {}, "http://other.example/api/mcp");
      expect(elsewhere.status).toBe(401);
      expect((await mcp(t.access_token, "tools/list", {})).status).toBe(200);
    });

    it("an expired access token is refused; a signed-out call is 401 with the metadata pointer", async () => {
      const { resolveTokenCaller } = await import("@/lib/mcp/token");
      const t = await connect(P.athlete);
      expect(await resolveTokenCaller(t.access_token, new Date(Date.now() + 3601_000), `${SITE}/api/mcp`)).toBeNull();
      const none = await mcp(null, "tools/list", {});
      expect(none.status).toBe(401);
      expect(none.challenge).toBe(`Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp"`);
    });
  });

  describe("refresh and revoke", () => {
    it("rotation: the new pair works, the old refresh token and the old access token don't", async () => {
      const t = await connect(P.athlete);
      const id = (await prisma.mcpToken.findFirstOrThrow({ where: { clientId: t.clientId } })).id;
      expect((await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: "someone-else" })).json.error).toBe("invalid_grant");
      const r = await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: t.clientId, resource: `${SITE}/api/mcp` });
      expect(r.status).toBe(200);
      expect(r.json.refresh_token).not.toBe(t.refresh_token);
      expect((await mcp(r.json.access_token, "tools/list", {})).status).toBe(200);
      expect((await mcp(t.access_token, "tools/list", {})).status).toBe(401);
      const reused = await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: t.clientId });
      expect(reused).toMatchObject({ status: 400, json: { error: "invalid_grant" } });
      // Still one connection, same id.
      expect(await prisma.mcpToken.count({ where: { clientId: t.clientId } })).toBe(1);
      expect((await prisma.mcpToken.findFirstOrThrow({ where: { clientId: t.clientId } })).id).toBe(id);
    });

    it("revoked in Connect your AI: 401 with the metadata pointer, and the refresh token is dead too", async () => {
      const { listMcpTokens, revokeMcpToken, createMcpToken } = await import("@/lib/actions/mcp-tokens");
      const t = await connect(P.coach, "ChatGPT");
      await signIn(P.coach);
      const pat = await createMcpToken({ name: "Laptop" });
      const listed = await listMcpTokens();
      const app = listed.find((x) => x.app && x.name === "ChatGPT")!;
      expect(app).toEqual({ id: expect.any(String), name: "ChatGPT", app: true, createdAt: expect.any(String), lastUsedAt: null, revokedAt: null });
      expect(listed.find((x) => pat.ok && x.id === pat.id)?.app).toBe(false);
      // Someone else can't revoke it.
      await signIn(P.athlete);
      expect((await revokeMcpToken({ id: app.id })).ok).toBe(false);
      await signIn(P.coach);
      expect(await revokeMcpToken({ id: app.id })).toEqual({ ok: true });
      current.user = null;
      const after = await mcp(t.access_token, "tools/list", {});
      expect(after.status).toBe(401);
      expect(after.challenge).toContain(`resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp"`);
      expect((await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: t.clientId })).json.error).toBe("invalid_grant");
      // A revoked connection leaves the list (an app reconnecting makes a new one); personal tokens stay, struck through.
      await signIn(P.coach);
      expect((await listMcpTokens()).some((x) => x.id === app.id)).toBe(false);
    });

    it("a refresh token unused for 60 days lapses", async () => {
      const { refresh } = await import("./server");
      const t = await connect(P.athlete);
      const later = new Date(Date.now() + 61 * 24 * 3_600_000);
      expect(await refresh({ refresh_token: t.refresh_token, client_id: t.clientId }, SITE, later)).toMatchObject({ error: "invalid_grant" });
    });
  });

  it("app connections don't count against the 10 personal tokens", async () => {
    const { createMcpToken, revokeMcpToken, listMcpTokens } = await import("@/lib/actions/mcp-tokens");
    for (let i = 0; i < 3; i++) await connect(P.other, `App ${i}`);
    await signIn(P.other);
    for (let i = 0; i < 10; i++) expect((await createMcpToken({ name: `t${i}` })).ok).toBe(true);
    expect((await createMcpToken({ name: "11" })).ok).toBe(false);
    for (const x of await listMcpTokens()) await revokeMcpToken({ id: x.id });
    current.user = null;
  });
});
