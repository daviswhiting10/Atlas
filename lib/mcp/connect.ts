import { MCP_ENDPOINT_PATH } from "@/lib/mcp/token-shared";

/** One shell word in single quotes: safe for any token or URL (a ' becomes '\''). */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** The MCP endpoint on this site: the origin (no trailing slash) plus MCP_ENDPOINT_PATH. */
export function mcpUrl(origin: string): string {
  return origin.replace(/\/+$/, "") + MCP_ENDPOINT_PATH;
}

/**
 * The Claude Code command that adds Atlas as an HTTP MCP server named "atlas", for every project on that
 * computer (user scope). Syntax checked against `claude mcp add --help`.
 */
export function claudeCodeCommand(origin: string, token: string): string {
  return `claude mcp add --transport http --scope user atlas ${shellQuote(mcpUrl(origin))} --header ${shellQuote(`Authorization: Bearer ${token}`)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov 27", or "Nov 27, 2025" outside the current year. Local time. */
export function shortDate(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? day : `${day}, ${d.getFullYear()}`;
}

/** A token counts as "just now" for this long after its last use (it is written at most once a minute, so a use can be that old already). */
export const JUST_NOW_MS = 120_000;

/** "just now", "5 min ago", "3 h ago", "yesterday", or "Nov 27". */
export function agoLabel(iso: string, now: Date = new Date()): string {
  const ms = now.getTime() - new Date(iso).getTime();
  if (ms < JUST_NOW_MS) return "just now";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  if (h < 48) return "yesterday";
  return shortDate(iso, now);
}

/** The one grey line under a token's name: Connected (it has made a call, and when), Not connected yet, or Revoked.
 * An app connection (OAuth, `app`) is connected once it is approved, so before its first call it says when. */
export function tokenLine(t: { app?: boolean; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }, now: Date = new Date()): string {
  if (t.revokedAt) return `Revoked ${shortDate(t.revokedAt, now)}`;
  if (!t.lastUsedAt && t.app) return `Connected ${shortDate(t.createdAt, now)} · not used yet`;
  if (!t.lastUsedAt) return `Not connected yet · created ${shortDate(t.createdAt, now)}`;
  return `Connected, last used ${agoLabel(t.lastUsedAt, now)}`;
}
