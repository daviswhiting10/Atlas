/**
 * The OAuth authorization server behind /oauth/*: client registration, authorization codes, and tokens.
 *
 * Every secret (code, access token, refresh token) is 32 random bytes, handed out once and stored only as its SHA-256.
 * An access token is an McpToken row with clientId set, so /api/mcp resolves it through the same lookup as a personal
 * access token (lib/mcp/token.ts) and the role gate, client scoping, audit and write limit are the same. One row is one
 * connection: a refresh replaces both of its hashes in place, so the connection keeps its id, its name and its place
 * in Connect your AI, and revoking it there ends both tokens at once.
 */

import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { callerForUser } from "@/lib/mcp/caller";
import { ACCESS_TOKEN_PREFIX, generateToken, hashToken } from "@/lib/mcp/token";
import {
  ACCESS_TTL_S,
  CHALLENGE_SHAPE,
  CODE_TTL_MS,
  REFRESH_TTL_MS,
  allowedRedirectUri,
  pkceMatches,
  redirectMatches,
  resolveResource,
} from "./policy";

export const REFRESH_TOKEN_PREFIX = "atlas_ort_";
export const CODE_PREFIX = "atlas_oac_";
const SECRET_SHAPE = (prefix: string) => new RegExp(`^${prefix}[A-Za-z0-9_-]{43}$`);

/** An OAuth error as RFC 6749 section 5.2 shapes it. */
export type OAuthError = { error: string; error_description: string; status: 400 | 401 };
const fail = (error: string, error_description: string, status: 400 | 401 = 400): OAuthError => ({ error, error_description, status });

// ── Registration (RFC 7591) ──────────────────────────────────────────────────

const Registration = z.object({
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  client_name: z.string().max(200).optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
});

/** What a registered client is called on the consent screen and in Connect your AI. */
export function clientName(raw: string | undefined): string {
  const name = (raw ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60);
  return name || "An AI app";
}

/**
 * Register a client. Public clients only: whatever token_endpoint_auth_method was asked for, the answer is "none"
 * (RFC 7591 section 3.2.1 lets the server replace it), because PKCE is the proof and there is no secret to leak.
 */
export async function registerClient(body: unknown, now = new Date()) {
  const parsed = Registration.safeParse(body);
  if (!parsed.success) return fail("invalid_client_metadata", "redirect_uris is required: a list of https (or http loopback) URLs.");
  const m = parsed.data;
  const bad = m.redirect_uris.find((u) => !allowedRedirectUri(u));
  if (bad !== undefined) return fail("invalid_redirect_uri", "Each redirect URI must be https, or http on localhost, with no fragment.");
  if (m.grant_types && m.grant_types.some((g) => g !== "authorization_code" && g !== "refresh_token")) {
    return fail("invalid_client_metadata", "Only the authorization_code and refresh_token grants are supported.");
  }
  if (m.response_types && m.response_types.some((r) => r !== "code")) return fail("invalid_client_metadata", "Only response type code is supported.");

  const row = await prisma.oAuthClient.create({ data: { name: clientName(m.client_name), redirectUris: m.redirect_uris, createdAt: now }, select: { id: true, name: true, redirectUris: true, createdAt: true } });
  return {
    client_id: row.id,
    client_id_issued_at: Math.floor(row.createdAt.getTime() / 1000),
    client_name: row.name,
    redirect_uris: row.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

// ── Authorization request ────────────────────────────────────────────────────

export const AUTHORIZE_KEYS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "resource", "scope"] as const;
export type AuthorizeParams = Partial<Record<(typeof AUTHORIZE_KEYS)[number], string>>;

export type AuthorizeCheck =
  /** Can't trust the redirect URI (unknown client, unregistered URI): say so here, never redirect. */
  | { kind: "fatal"; message: string }
  /** The redirect URI is the client's own: send the error back to it. */
  | { kind: "error"; redirectUri: string; error: string; description: string; state?: string }
  | { kind: "ok"; client: { id: string; name: string }; redirectUri: string; challenge: string; resource: string; state?: string };

/** Check an authorization request (RFC 6749 section 4.1.1 with OAuth 2.1's rules: PKCE S256 required). */
export async function checkAuthorize(p: AuthorizeParams, origin: string): Promise<AuthorizeCheck> {
  const client = p.client_id && p.client_id.length <= 64 ? await prisma.oAuthClient.findUnique({ where: { id: p.client_id }, select: { id: true, name: true, redirectUris: true } }) : null;
  if (!client) return { kind: "fatal", message: "This app isn't registered with Atlas. Start again from the app." };

  const redirectUri = p.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !redirectMatches(redirectUri, client.redirectUris)) return { kind: "fatal", message: "This sign-in link doesn't match the app's registration. Start again from the app." };

  const state = p.state;
  const error = (error: string, description: string): AuthorizeCheck => ({ kind: "error", redirectUri, error, description, state });
  if (p.response_type !== "code") return error("unsupported_response_type", "Only response_type=code is supported.");
  if (!p.code_challenge || !CHALLENGE_SHAPE.test(p.code_challenge)) return error("invalid_request", "PKCE is required: send code_challenge (S256).");
  if (p.code_challenge_method !== "S256") return error("invalid_request", "PKCE code_challenge_method must be S256.");
  const resource = resolveResource(p.resource, origin);
  if (!resource) return error("invalid_target", "This server only issues tokens for its own /api/mcp.");

  return { kind: "ok", client: { id: client.id, name: client.name }, redirectUri, challenge: p.code_challenge, resource, state };
}

/** After Allow: a single-use code for this user, valid for CODE_TTL_MS. */
export async function issueCode(userId: string, ok: Extract<AuthorizeCheck, { kind: "ok" }>, now = new Date()): Promise<string> {
  const code = generateToken(CODE_PREFIX);
  await prisma.oAuthCode.create({
    data: { codeHash: hashToken(code), clientId: ok.client.id, userId, redirectUri: ok.redirectUri, codeChallenge: ok.challenge, resource: ok.resource, expiresAt: new Date(now.getTime() + CODE_TTL_MS) },
  });
  return code;
}

// ── Token endpoint ───────────────────────────────────────────────────────────

export type TokenResponse = { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string };

function newPair(now: Date) {
  const access = generateToken(ACCESS_TOKEN_PREFIX);
  const refresh = generateToken(REFRESH_TOKEN_PREFIX);
  return {
    response: { access_token: access, token_type: "Bearer" as const, expires_in: ACCESS_TTL_S, refresh_token: refresh },
    data: { tokenHash: hashToken(access), refreshHash: hashToken(refresh), expiresAt: new Date(now.getTime() + ACCESS_TTL_S * 1000), refreshExpiresAt: new Date(now.getTime() + REFRESH_TTL_MS) },
  };
}

/** grant_type=authorization_code: the code, its client, its redirect URI and the PKCE verifier must all match. */
export async function exchangeCode(f: Record<string, string | undefined>, origin: string, now = new Date()): Promise<TokenResponse | OAuthError> {
  const invalid = fail("invalid_grant", "The authorization code is invalid, expired or already used.");
  if (!f.code || !SECRET_SHAPE(CODE_PREFIX).test(f.code)) return invalid;
  const row = await prisma.oAuthCode.findUnique({ where: { codeHash: hashToken(f.code) } });
  if (!row) return invalid;
  if (row.usedAt) {
    // A code presented twice was likely stolen: end the connection it already made (OAuth 2.1 section 4.1.3).
    if (row.tokenId) await prisma.mcpToken.updateMany({ where: { id: row.tokenId, revokedAt: null }, data: { revokedAt: now } });
    return invalid;
  }
  if (row.expiresAt <= now) return invalid;
  if (!f.client_id || f.client_id !== row.clientId) return invalid;
  if (!f.redirect_uri || f.redirect_uri !== row.redirectUri) return invalid;
  // PKCE before the code is spent, so someone without the verifier can't use it up.
  if (!f.code_verifier || !(await pkceMatches(f.code_verifier, row.codeChallenge))) return invalid;
  if (f.resource !== undefined && resolveResource(f.resource, origin) !== row.resource) return fail("invalid_target", "The resource doesn't match the authorization.");

  const claimed = await prisma.oAuthCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
  if (claimed.count !== 1) return invalid;
  if (!(await callerForUser(row.userId))) return invalid;

  const client = await prisma.oAuthClient.findUnique({ where: { id: row.clientId }, select: { name: true } });
  const pair = newPair(now);
  const token = await prisma.mcpToken.create({
    data: { userId: row.userId, clientId: row.clientId, name: client?.name ?? "An AI app", resource: row.resource, createdAt: now, ...pair.data },
    select: { id: true },
  });
  await prisma.oAuthCode.update({ where: { id: row.id }, data: { tokenId: token.id } });
  return pair.response;
}

/**
 * grant_type=refresh_token: rotation (OAuth 2.1 section 4.3.1, required for public clients). The new pair replaces the
 * old in one conditional write, so a refresh token works once; the old access token stops at the same moment.
 */
export async function refresh(f: Record<string, string | undefined>, origin: string, now = new Date()): Promise<TokenResponse | OAuthError> {
  const invalid = fail("invalid_grant", "The refresh token is invalid, expired or revoked.");
  if (!f.refresh_token || !SECRET_SHAPE(REFRESH_TOKEN_PREFIX).test(f.refresh_token)) return invalid;
  const oldHash = hashToken(f.refresh_token);
  const row = await prisma.mcpToken.findUnique({ where: { refreshHash: oldHash }, select: { id: true, userId: true, clientId: true, revokedAt: true, refreshExpiresAt: true, resource: true } });
  if (!row || row.revokedAt || !row.clientId || !row.refreshExpiresAt || row.refreshExpiresAt <= now) return invalid;
  if (!f.client_id || f.client_id !== row.clientId) return invalid;
  if (f.resource !== undefined && resolveResource(f.resource, origin) !== row.resource) return fail("invalid_target", "The resource doesn't match the authorization.");
  if (!(await callerForUser(row.userId))) return invalid;

  const pair = newPair(now);
  const rotated = await prisma.mcpToken.updateMany({ where: { id: row.id, refreshHash: oldHash, revokedAt: null }, data: pair.data });
  return rotated.count === 1 ? pair.response : invalid;
}

/** The token endpoint's body: form-encoded (RFC 6749 section 4.1.3; Claude and ChatGPT send this), JSON tolerated. */
export function tokenFields(contentType: string | null, text: string): Record<string, string | undefined> {
  if ((contentType ?? "").includes("application/json")) {
    try {
      const j = JSON.parse(text) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(j).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}
