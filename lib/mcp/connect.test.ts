import { describe, expect, it } from "vitest";
import { agoLabel, claudeCodeCommand, mcpUrl, shellQuote, shortDate, tokenLine } from "@/lib/mcp/connect";

describe("claudeCodeCommand", () => {
  it("adds an HTTP server named atlas at origin + /api/mcp with a bearer header", () => {
    expect(claudeCodeCommand("https://atlas.example.app", "atlas_mcp_abc")).toBe(
      "claude mcp add --transport http --scope user atlas 'https://atlas.example.app/api/mcp' --header 'Authorization: Bearer atlas_mcp_abc'"
    );
  });
  it("drops a trailing slash on the origin and keeps a port", () => {
    expect(mcpUrl("http://localhost:3000/")).toBe("http://localhost:3000/api/mcp");
  });
  it("quotes anything a shell would split or expand", () => {
    expect(shellQuote("a b$HOME`x`")).toBe("'a b$HOME`x`'");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
    expect(claudeCodeCommand("https://x.app", "t'k")).toContain(`--header 'Authorization: Bearer t'\\''k'`);
  });
});

describe("date labels", () => {
  const now = new Date(2026, 10, 27, 12);
  it("shows month and day this year, and the year otherwise", () => {
    expect(shortDate(new Date(2026, 10, 3, 9).toISOString(), now)).toBe("Nov 3");
    expect(shortDate(new Date(2025, 0, 15, 9).toISOString(), now)).toBe("Jan 15, 2025");
  });
  it("says Not connected yet, Connected with when it was last used, or Revoked", () => {
    const created = new Date(2026, 10, 25, 9).toISOString();
    expect(tokenLine({ createdAt: created, lastUsedAt: null, revokedAt: null }, now)).toBe("Not connected yet · created Nov 25");
    expect(tokenLine({ createdAt: created, lastUsedAt: new Date(2026, 10, 27, 8).toISOString(), revokedAt: null }, now)).toBe("Connected, last used 4 h ago");
    expect(tokenLine({ createdAt: created, lastUsedAt: null, revokedAt: new Date(2026, 10, 26, 8).toISOString() }, now)).toBe("Revoked Nov 26");
    expect(tokenLine({ app: true, createdAt: created, lastUsedAt: null, revokedAt: null }, now)).toBe("Connected Nov 25 · not used yet");
  });
  it("after the first call the row says Connected, last used just now", () => {
    const created = new Date(2026, 10, 27, 11, 50).toISOString();
    const first = new Date(now.getTime() - 20_000).toISOString();
    expect(tokenLine({ createdAt: created, lastUsedAt: first, revokedAt: null }, now)).toBe("Connected, last used just now");
  });
  it("ages from just now to minutes, hours, yesterday, then a date", () => {
    const at = (ms: number) => new Date(now.getTime() - ms).toISOString();
    expect(agoLabel(at(119_000), now)).toBe("just now");
    expect(agoLabel(at(5 * 60_000), now)).toBe("5 min ago");
    expect(agoLabel(at(3 * 3600_000), now)).toBe("3 h ago");
    expect(agoLabel(at(30 * 3600_000), now)).toBe("yesterday");
    expect(agoLabel(at(5 * 86400_000), now)).toBe("Nov 22");
  });
});

import { readFileSync } from "node:fs";
describe("Connect your AI: the first call shows by itself", () => {
  const c = readFileSync(new URL("../../components/settings/ConnectAI.tsx", import.meta.url), "utf8");
  it("reads the list again while a new token is on screen or one has never been used (only while visible, for a limited time)", () => {
    expect(c).toContain("const waiting = created != null ||");
    expect(c).toContain('document.visibilityState !== "visible"');
    expect(c).toContain("15 * 60_000");
  });
  it("says Waiting, then Connected, under the command", () => {
    expect(c).toContain("Waiting for the first call…");
    expect(c).toContain("Connected, last used");
  });
  it("Copy command is the primary button; the name is already filled in", () => {
    expect(c).toContain('label="Copy command" className={cn(primary, "w-full")}');
    expect(c).toContain('useState("Claude")');
  });
});
