// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Largest triangle three buckets (Steinarsson 2013), the TypeScript twin of the import filters' Python one: which of
 * `points` (sorted by x) to draw so that at most `threshold` of them keep the curve's look, peaks and drops among it.
 * The first and the last point are always kept; each bucket between gives the point that makes the largest triangle with
 * the point kept before it and the average of the next bucket. Returns the kept points' indices, in order.
 */
export function lttb(points: readonly (readonly [number, number])[], threshold: number): number[] {
  const n = points.length;
  if (threshold >= n || threshold < 3) return Array.from({ length: n }, (_, i) => i);
  const kept = [0];
  const every = (n - 2) / (threshold - 2);
  let a = 0;
  for (let i = 0; i < threshold - 2; i++) {
    const [nextFrom, nextTo] = [Math.floor((i + 1) * every) + 1, Math.min(n, Math.floor((i + 2) * every) + 1)];
    let [avgX, avgY] = [0, 0];
    for (let j = nextFrom; j < nextTo; j++) {
      avgX += points[j][0];
      avgY += points[j][1];
    }
    const count = Math.max(1, nextTo - nextFrom);
    [avgX, avgY] = [avgX / count, avgY / count];
    const [from, to] = [Math.floor(i * every) + 1, Math.floor((i + 1) * every) + 1];
    const [ax, ay] = points[a];
    let [best, area] = [from, -1];
    for (let j = from; j < to; j++) {
      const s = Math.abs((ax - avgX) * (points[j][1] - ay) - (ax - points[j][0]) * (avgY - ay));
      if (s > area) [best, area] = [j, s];
    }
    kept.push(best);
    a = best;
  }
  kept.push(n - 1);
  return kept;
}
