// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { readingLine } from "./readingLine";

// Three headings, as in a note whose last two sections are shorter than the window.
const headings = (tops: number[]) => tops.map((top, i) => ({ line: (i + 1) * 10, top }));
const view = { top: 100, bottom: 600, scrollTop: 900, atEnd: false };

describe("where the reader is", () => {
  it("is the last heading at or above the top of the visible text", () => {
    expect(readingLine(headings([-400, 101, 300]), view)).toBe(10);
    expect(readingLine(headings([-400, 100, 300]), view)).toBe(20);
  });

  it("is no heading above the first", () => {
    expect(readingLine(headings([150, 300, 450]), view)).toBe(0);
  });

  it("is the last heading in view at the end of the note, where the last headings can't reach the top", () => {
    expect(readingLine(headings([-400, 300, 450]), { ...view, atEnd: true })).toBe(30);
  });

  it("is the heading jumped to, wherever it stopped, until the reader scrolls on", () => {
    const end = { ...view, atEnd: true };
    expect(readingLine(headings([-400, 300, 450]), end, { line: 20, scrollTop: 900 })).toBe(20);
    expect(readingLine(headings([-380, 320, 470]), { ...view, scrollTop: 880 }, { line: 20, scrollTop: 900 })).toBe(10);
  });
});
