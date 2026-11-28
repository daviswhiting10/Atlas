/**
 * Who runs this Atlas: the logins that may make a coach's sign-in link (Settings → Coach sign-in link). By user id
 * (an opaque id, not an address: this repository is public). ATLAS_OWNER_USER_IDS (comma-separated) replaces the default.
 * Pure.
 */
const DEFAULT_OWNERS = ["cmp7iwdqm00005gbp35l2bjff"];

export function ownerIds(env: Record<string, string | undefined> = process.env): string[] {
  const set = env.ATLAS_OWNER_USER_IDS?.split(",").map((s) => s.trim()).filter(Boolean);
  return set && set.length > 0 ? set : DEFAULT_OWNERS;
}

export const isOwner = (userId: string | null | undefined, env?: Record<string, string | undefined>): boolean =>
  !!userId && ownerIds(env).includes(userId);
