import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

import { readFileSync } from "node:fs";
import { RULES, TOOLS } from "./server";

/** Every property name anywhere in a JSON Schema, nested objects and arrays included. */
function keys(schema: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) schema.forEach((s) => keys(s, out));
  else if (schema && typeof schema === "object") {
    for (const [k, v] of Object.entries(schema)) {
      if (k === "properties" && v && typeof v === "object") Object.keys(v).forEach((p) => out.add(p));
      keys(v, out);
    }
  }
  return out;
}

describe("no MCP tool can set the minor flag or touch photos", () => {
  const writes = TOOLS.filter((t) => t.permission === "write");

  it("covers the write tools", () => {
    expect(writes.map((t) => t.name).sort()).toEqual(["create_plan_from_outline", "edit_plan", "log_off_plan_workout", "log_workout", "move_session"]);
  });

  it.each(TOOLS.map((t) => [t.name, t] as const))("%s: no isMinor, isYouth or photo field in its input", (_, t) => {
    const names = Array.from(keys(z.toJSONSchema(t.input, { io: "input", unrepresentable: "any" })));
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => /isMinor|isYouth|minor|youth|photo/i.test(n))).toEqual([]);
  });
});

describe("the server instructions say what makes \"done\" true", () => {
  it("finish reported sets, edits reach every remaining week, add on a weekday, move_session", () => {
    expect(RULES).toContain("complete: true, unless they say they are still training");
    expect(RULES).toContain("every remaining week unless the user asks for this week only");
    expect(RULES).toContain("weekday");
    expect(RULES).toContain("move_session");
  });
  it("both the athlete's and the coach's instructions carry them", () => {
    const src = readFileSync(new URL("./server.ts", import.meta.url), "utf8");
    expect(src.match(/\$\{RULES\}/g)).toHaveLength(2);
  });
});
