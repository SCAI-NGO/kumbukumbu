// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { wordDiff } from "./wordDiff";

describe("the word diff of Changes", () => {
  it("marks the words changed, the rest as it was", () => {
    expect(wordDiff("we met teh team today", "We met the team today")).toEqual([
      { kind: "removed", text: "we" },
      { kind: "added", text: "We" },
      { kind: "same", text: " met " },
      { kind: "removed", text: "teh" },
      { kind: "added", text: "the" },
      { kind: "same", text: " team today" },
    ]);
  });

  it("counts a changed line break as a change of space", () => {
    expect(wordDiff("one\ntwo", "one two")).toEqual([
      { kind: "same", text: "one" },
      { kind: "removed", text: "\n" },
      { kind: "added", text: " " },
      { kind: "same", text: "two" },
    ]);
  });

  it("is nothing for two empty texts", () => {
    expect(wordDiff("", "")).toEqual([]);
  });
});
