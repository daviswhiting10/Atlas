import { describe, expect, it } from "vitest";
import { isOwner, ownerIds } from "./owner";

describe("who may make a coach's sign-in link", () => {
  it("the default owner, or exactly the ids the environment names", () => {
    const [first] = ownerIds({});
    expect(isOwner(first, {})).toBe(true);
    expect(isOwner("someone-else", {})).toBe(false);
    expect(isOwner(first, { ATLAS_OWNER_USER_IDS: "a, b" })).toBe(false);
    expect(isOwner("b", { ATLAS_OWNER_USER_IDS: "a, b" })).toBe(true);
  });
  it("nobody signed in is never the owner", () => {
    expect(isOwner(undefined)).toBe(false);
    expect(isOwner("")).toBe(false);
  });
});
