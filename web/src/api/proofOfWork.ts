// SPDX-License-Identifier: AGPL-3.0-or-later

/** How many zero bits `hash` starts with. */
export function leadingZeroBits(hash: Uint8Array): number {
  let bits = 0;
  for (const byte of hash) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(byte) - 24;
  }
  return bits;
}

const encoder = new TextEncoder();

/**
 * The access request form's proof of work (access requests design §3): the first number `n` such that SHA-256 of
 * `"{challenge}:{n}"` starts with `difficulty` zero bits, about 2^difficulty hashes. Runs on the page's own thread
 * between its awaits, a batch at a time, so typing stays smooth; `signal` stops it when the page is left.
 */
export async function solve(challenge: string, difficulty: number, signal?: AbortSignal): Promise<string> {
  const batch = 512;
  for (let n = 0; ; n += batch) {
    signal?.throwIfAborted();
    const hashes = await Promise.all(
      Array.from({ length: batch }, (_, i) => crypto.subtle.digest("SHA-256", encoder.encode(`${challenge}:${n + i}`))),
    );
    const found = hashes.findIndex((hash) => leadingZeroBits(new Uint8Array(hash)) >= difficulty);
    if (found >= 0) return String(n + found);
  }
}
