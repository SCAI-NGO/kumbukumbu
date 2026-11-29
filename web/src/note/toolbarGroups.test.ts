// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { fold, groups, widthOf } from "./toolbarGroups";

describe("fold", () => {
  it("shows every group where the width isn't known yet", () => {
    expect(fold(0)).toEqual({ shown: groups, folded: [] });
  });

  it("shows every group where they fit", () => {
    expect(fold(widthOf(groups, false))).toEqual({ shown: groups, folded: [] });
  });

  it("folds Cleanup first, then Insert, Blocks and Inline, into ⋯ in the toolbar's order", () => {
    // ⋯ takes as much room as Cleanup gives: the first fold that makes room takes Insert along.
    expect(fold(widthOf(groups, false) - 1).folded).toEqual(["insert", "cleanup"]);
    const steps = [
      ["insert", "cleanup"],
      ["blocks", "insert", "cleanup"],
      ["inline", "blocks", "insert", "cleanup"],
    ];
    for (const folded of steps) {
      const shown = groups.filter((g) => !folded.includes(g));
      expect(fold(widthOf(shown, true))).toEqual({ shown, folded });
    }
    expect(fold(widthOf(["history", "heading", "inline", "blocks"], true) - 1).folded).toEqual(steps[1]);
  });

  it("never folds History or Heading, however narrow", () => {
    expect(fold(40)).toEqual({ shown: ["history", "heading"], folded: ["inline", "blocks", "insert", "cleanup"] });
  });
});
