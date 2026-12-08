// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { lttb } from "./lttb";

describe("LTTB thinning", () => {
  it("keeps every point where there are no more than asked for", () => {
    const pts: [number, number][] = [[0, 1], [1, 2], [2, 3]];
    expect(lttb(pts, 5)).toEqual([0, 1, 2]);
  });

  it("keeps the first and the last point and as many as asked for, in order", () => {
    const pts = Array.from({ length: 1000 }, (_, i): [number, number] => [i, Math.sin(i / 20)]);
    const kept = lttb(pts, 50);
    expect(kept.length).toBe(50);
    expect(kept[0]).toBe(0);
    expect(kept.at(-1)).toBe(999);
    expect(kept.every((v, i) => i === 0 || v > kept[i - 1])).toBe(true);
  });

  it("keeps a spike and a sudden drop", () => {
    const pts = Array.from({ length: 10000 }, (_, i): [number, number] => [i, i < 6000 ? 690 : 550]);
    pts[3000] = [3000, 900];
    const kept = lttb(pts, 100).map((i) => pts[i][1]);
    expect(kept).toContain(900);
    expect(kept).toContain(550);
    expect(kept).toContain(690);
  });
});
