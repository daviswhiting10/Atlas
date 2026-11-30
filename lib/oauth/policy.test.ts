import { createHash } from "crypto";
import { describe, expect, it } from "vitest";
import {
  allowedRedirectUri,
  authorizationServerMetadata,
  clientRedirect,
  pkceMatches,
  protectedResourceMetadata,
  prmUrlFor,
  publicOrigin,
  redirectMatches,
  resolveResource,
  safeReturnPath,
  wwwAuthenticate,
} from "./policy";

const O = "https://atlas.example";
const challengeOf = (v: string) => createHash("sha256").update(v).digest("base64url");

describe("metadata", () => {
  it("the resource is /api/mcp, its metadata names this site as the one authorization server", () => {
    expect(protectedResourceMetadata(O)).toMatchObject({ resource: "https://atlas.example/api/mcp", authorization_servers: ["https://atlas.example"] });
    expect(prmUrlFor(O)).toBe("https://atlas.example/.well-known/oauth-protected-resource/api/mcp");
  });

  it("advertises what Claude and ChatGPT check before they start", () => {
    const m = authorizationServerMetadata(O);
    expect(m.issuer).toBe(O);
    expect(m.code_challenge_methods_supported).toEqual(["S256"]);
    expect(m.token_endpoint_auth_methods_supported).toEqual(["none"]);
    expect(m.registration_endpoint).toBe("https://atlas.example/oauth/register");
    expect(m.authorization_response_iss_parameter_supported).toBe(true);
    expect(m.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
    // Not offered until the server fetches metadata documents.
    expect(m).not.toHaveProperty("client_id_metadata_document_supported");
  });

  it("the 401 challenge points at the metadata", () => {
    expect(wwwAuthenticate(O)).toBe('Bearer resource_metadata="https://atlas.example/.well-known/oauth-protected-resource/api/mcp"');
    expect(wwwAuthenticate(O, "invalid_token")).toContain('error="invalid_token"');
  });

  it("the origin is AUTH_URL's when set, else the request's", () => {
    expect(publicOrigin("http://internal:3000/api/mcp", "https://atlas.example/")).toBe(O);
    expect(publicOrigin("http://localhost:3990/x", "")).toBe("http://localhost:3990");
  });
});

describe("redirect URIs", () => {
  it("registration takes https and http loopback only, never a fragment or credentials", () => {
    for (const ok of ["https://claude.ai/api/mcp/auth_callback", "https://chatgpt.com/connector_platform_oauth_redirect", "http://localhost:3118/callback", "http://127.0.0.1/callback", "http://[::1]:9/cb"]) expect(allowedRedirectUri(ok), ok).toBe(true);
    for (const bad of ["http://claude.ai/cb", "https://x.example/cb#frag", "javascript:alert(1)", "https://u:p@x.example/cb", "not a url", "ftp://x.example/"]) expect(allowedRedirectUri(bad), bad).toBe(false);
  });

  it("match exactly, except a loopback port (Claude Code picks one per session)", () => {
    const reg = ["https://claude.ai/api/mcp/auth_callback", "http://localhost/callback", "http://127.0.0.1/callback"];
    expect(redirectMatches("https://claude.ai/api/mcp/auth_callback", reg)).toBe(true);
    expect(redirectMatches("http://localhost:51234/callback", reg)).toBe(true);
    expect(redirectMatches("http://127.0.0.1:8080/callback", reg)).toBe(true);
    for (const bad of ["https://claude.ai/api/mcp/auth_callback/", "https://claude.ai/api/mcp/auth_callback?x=1", "https://claude.ai.evil.example/api/mcp/auth_callback", "http://localhost:5/other", "http://localhost:5/callback?x=1", "https://localhost:5/callback"]) {
      expect(redirectMatches(bad, reg), bad).toBe(false);
    }
  });

  it("the way back carries code or error, state, and always iss", () => {
    const u = new URL(clientRedirect("https://claude.ai/api/mcp/auth_callback", { code: "c", state: "s", error: undefined }, O));
    expect(Object.fromEntries(u.searchParams)).toEqual({ code: "c", state: "s", iss: O });
  });
});

describe("resource (RFC 8707)", () => {
  it("absent means this server; the same URI in another case or with a slash is this server; anything else is refused", () => {
    expect(resolveResource(undefined, O)).toBe("https://atlas.example/api/mcp");
    expect(resolveResource("HTTPS://Atlas.Example/api/mcp/", O)).toBe("https://atlas.example/api/mcp");
    for (const bad of ["https://evil.example/api/mcp", "https://atlas.example/", "https://atlas.example/api/other", "https://atlas.example/api/mcp#x", "nope"]) expect(resolveResource(bad, O), bad).toBeNull();
  });
});

describe("PKCE S256", () => {
  it("the right verifier passes; a wrong, short or plain one doesn't", async () => {
    const v = "a".repeat(20) + "-._~" + "B".repeat(30);
    expect(await pkceMatches(v, challengeOf(v))).toBe(true);
    expect(await pkceMatches(v + "x", challengeOf(v))).toBe(false);
    expect(await pkceMatches("short", challengeOf("short"))).toBe(false);
    expect(await pkceMatches(v, v)).toBe(false);
  });
});

describe("coming back after sign-in", () => {
  it("only to a path on this site", () => {
    expect(safeReturnPath("/oauth/authorize?client_id=x&state=y")).toBe("/oauth/authorize?client_id=x&state=y");
    for (const bad of [null, "", "https://evil.example/", "//evil.example/x", "/\\evil.example", "javascript:alert(1)"]) expect(safeReturnPath(bad), String(bad)).toBeNull();
  });
});
