/**
 * For tests that aren't about the hash itself: mock "crypto" with this and
 * scrypt runs at 1/128 of the cost its options name (today's N=2^17 runs as
 * 2^10: 1 MB and about 1 ms, not 128 MB and 170 ms). The stored string still
 * says N=2^17, and every call scales N the same way, so hash and verify still
 * pair up and different settings still give different keys.
 *
 *   vi.mock("crypto", async (real) => (await import("@/lib/auth/test-scrypt")).cheapScrypt(await real()));
 *
 * Why: at the real cost each hash takes 128 MB; under memory pressure from
 * the rest of the suite and the machine, a few seconds each, and tests that
 * do several timed out. lib/password.test.ts keeps one test at the real cost.
 */
import type * as Crypto from "crypto";

export const COST_SCALE = 128;

export function cheapScrypt(real: typeof Crypto, isReal: () => boolean = () => false): typeof Crypto {
  const scaled = (opts: Crypto.ScryptOptions): Crypto.ScryptOptions =>
    isReal() ? opts : { ...opts, N: Math.max(2, (opts.N ?? 16384) / COST_SCALE) };
  const scrypt = (password: Crypto.BinaryLike, salt: Crypto.BinaryLike, keylen: number, opts: Crypto.ScryptOptions, cb: (err: Error | null, key: Buffer) => void) =>
    real.scrypt(password, salt, keylen, scaled(opts), cb);
  const scryptSync = (password: Crypto.BinaryLike, salt: Crypto.BinaryLike, keylen: number, opts: Crypto.ScryptOptions) =>
    real.scryptSync(password, salt, keylen, scaled(opts));
  const mocked = { ...real, scrypt, scryptSync } as typeof Crypto;
  return { ...mocked, default: mocked } as typeof Crypto;
}
