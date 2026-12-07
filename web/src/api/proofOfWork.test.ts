// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { leadingZeroBits, solve } from "./proofOfWork";

describe("proof of work", () => {
  it("counts zero bits across bytes", () => {
    expect(leadingZeroBits(new Uint8Array([0, 0, 0xff]))).toBe(16);
    expect(leadingZeroBits(new Uint8Array([0, 0x01]))).toBe(15);
    expect(leadingZeroBits(new Uint8Array([0x80]))).toBe(0);
    expect(leadingZeroBits(new Uint8Array([0x7f]))).toBe(1);
  });

  it("finds the first number whose hash starts with enough zero bits, as the server checks it", async () => {
    const challenge = "payload.mac";
    const nonce = await solve(challenge, 10);
    const hash = (n: number) => new Uint8Array(createHash("sha256").update(`${challenge}:${n}`).digest());
    expect(leadingZeroBits(hash(Number(nonce)))).toBeGreaterThanOrEqual(10);
    for (let n = 0; n < Number(nonce); n++) expect(leadingZeroBits(hash(n))).toBeLessThan(10);
  });

  it("stops when the page is left", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(solve("x", 30, controller.signal)).rejects.toThrow();
  });
});
