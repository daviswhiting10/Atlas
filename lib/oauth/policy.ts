/**
 * OAuth 2.1 for the MCP endpoint: the pure rules (no I/O, edge-safe: the middleware imports it).
 *
 * Atlas is its own authorization server. The issuer is the site's origin, the one protected resource is
 * `<origin>/api/mcp`, and the clients are AI apps (Claude, ChatGPT) that register themselves (RFC 7591) as public
 * clients and prove each code with PKCE S256. Requirements and sources: docs/mcp-roadmap.md, "Remote sign-in (OAuth)".
 */

import { MCP_ENDPOINT_PATH } from "@/lib/mcp/token-shared";

/** How long each thing lives. */
export const CODE_TTL_MS = 5 * 60_000;
export const ACCESS_TTL_S = 60 * 60;
/** A refresh token lapses after this long unused; every refresh starts it again. */
export const REFRESH_TTL_MS = 60 * 24 * 60 * 60_000;

export const PRM_PATH = "/.well-known/oauth-protected-resource";
export const AS_METADATA_PATH = "/.well-known/oauth-authorization-server";
export const AUTHORIZE_PATH = "/oauth/authorize";
export const TOKEN_PATH = "/oauth/token";
export const REGISTER_PATH = "/oauth/register";

/**
 * The site's public origin: AUTH_URL when set (what Auth.js and the sign-in links use), else the request's own.
 * The issuer, the resource and every metadata URL derive from it, so they always agree.
 */
export function publicOrigin(requestUrl: string, authUrl: string | undefined = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL): string {
  return new URL(authUrl || requestUrl).origin;
}

export const issuerFor = (origin: string) => origin;
/** The canonical URI of the MCP server (RFC 8707 / RFC 9728 `resource`): no trailing slash. */
export const resourceFor = (origin: string) => origin + MCP_ENDPOINT_PATH;
/** The protected resource metadata URL for /api/mcp, with the path inserted (RFC 9728 section 3.1). */
export const prmUrlFor = (origin: string) => origin + PRM_PATH + MCP_ENDPOINT_PATH;

/** The challenge on a 401 from /api/mcp (RFC 9728 section 5.1, RFC 6750 section 3). */
export function wwwAuthenticate(origin: string, error?: "invalid_token"): string {
  return `Bearer resource_metadata="${prmUrlFor(origin)}"` + (error ? `, error="${error}"` : "");
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: resourceFor(origin),
    authorization_servers: [issuerFor(origin)],
    bearer_methods_supported: ["header"],
    resource_name: "Atlas",
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: issuerFor(origin),
    authorization_endpoint: origin + AUTHORIZE_PATH,
    token_endpoint: origin + TOKEN_PATH,
    registration_endpoint: origin + REGISTER_PATH,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    // Every authorization response, errors included, carries iss (RFC 9207); ChatGPT then uses its stable redirect URI.
    authorization_response_iss_parameter_supported: true,
    // Refresh tokens are issued whatever the scope; listing it lets clients that wait for it ask.
    scopes_supported: ["offline_access"],
  };
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** A redirect URI a client may register: https, or http on a loopback host (MCP: "localhost or HTTPS"). No fragment. */
export function allowedRedirectUri(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.hash || raw.includes("#")) return false;
  if (u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && LOOPBACK.has(u.hostname);
}

/**
 * Does a redirect URI in an authorization request match one the client registered? Exactly, character for character,
 * except that an http loopback URI matches on any port (RFC 8252 section 7.3: native apps such as Claude Code pick a
 * free port per session).
 */
export function redirectMatches(requested: string, registered: readonly string[]): boolean {
  if (registered.includes(requested)) return true;
  let r: URL;
  try {
    r = new URL(requested);
  } catch {
    return false;
  }
  if (r.protocol !== "http:" || !LOOPBACK.has(r.hostname) || r.hash) return false;
  return registered.some((raw) => {
    try {
      const g = new URL(raw);
      return g.protocol === "http:" && g.hostname === r.hostname && g.pathname === r.pathname && g.search === r.search;
    } catch {
      return false;
    }
  });
}

/**
 * The resource a request names, checked against this server's: absent means this server (RFC 8707 makes it optional);
 * anything else must be the same URI, ignoring case in scheme and host and a trailing slash. Null when it names
 * somewhere else (error `invalid_target`).
 */
export function resolveResource(requested: string | null | undefined, origin: string): string | null {
  const ours = resourceFor(origin);
  if (requested === null || requested === undefined || requested === "") return ours;
  try {
    const u = new URL(requested);
    if (u.hash) return null;
    const norm = `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}${u.search}`.toLowerCase();
    return norm === ours.toLowerCase() ? ours : null;
  } catch {
    return null;
  }
}

/** PKCE S256 (RFC 7636 section 4.6): BASE64URL(SHA256(verifier)) === challenge. Web Crypto, so it runs anywhere. */
export async function pkceMatches(verifier: string, challenge: string): Promise<boolean> {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  let bin = "";
  for (let i = 0; i < digest.length; i++) bin += String.fromCharCode(digest[i]);
  const computed = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return computed.length === challenge.length && computed === challenge;
}

/** A code_challenge as RFC 7636 shapes it for S256: 43 base64url characters. */
export const CHALLENGE_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** The redirect back to the client: code or error, state when given, and iss always (RFC 9207). */
export function clientRedirect(redirectUri: string, params: Record<string, string | undefined>, issuer: string): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  u.searchParams.set("iss", issuer);
  return u.toString();
}

/** The hostname a consent screen shows for a redirect URI ("claude.ai"), and whether it is only this computer. */
export function redirectHost(redirectUri: string): { host: string; loopback: boolean } {
  const u = new URL(redirectUri);
  return { host: u.hostname, loopback: LOOPBACK.has(u.hostname) };
}

/** A same-site path to come back to after signing in ("/oauth/authorize?…"), or null for anything else. */
export function safeReturnPath(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  try {
    const u = new URL(raw, "http://x");
    return u.origin === "http://x" ? u.pathname + u.search : null;
  } catch {
    return null;
  }
}
