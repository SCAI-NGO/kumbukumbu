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

  it("folds Cleanup first, then Insert's Attachment and Code block, Blocks, Table and Formula, and Inline, into ⋯ in the toolbar's order", () => {
    // ⋯ takes as much room as Cleanup gives: the first fold that makes room takes Insert's first part along.
    expect(fold(widthOf(groups, false) - 1).folded).toEqual(["insert", "cleanup"]);
    const steps = [
      ["insert", "cleanup"],
      ["blocks", "insert", "cleanup"],
      ["blocks", "insert", "editors", "cleanup"],
      ["inline", "blocks", "insert", "editors", "cleanup"],
    ];
    for (const folded of steps) {
      const shown = groups.filter((g) => !folded.includes(g));
      expect(fold(widthOf(shown, true))).toEqual({ shown, folded });
    }
    expect(fold(widthOf(["history", "heading", "inline", "blocks", "editors"], true) - 1).folded).toEqual(steps[1]);
  });

  it("keeps Table and Formula in the bar at 1400 px with the side panel open", () => {
    // Measured in Chromium: the tree at its 318 px, the side panel's 300 px, the row's content box 766 px.
    expect(fold(766).shown).toContain("editors");
    expect(fold(766).shown).toContain("blocks");
  });

  it("counts Insert's two parts as one group, with one divider", () => {
    expect(widthOf(["history", "insert", "editors"], false) - widthOf(["history", "insert"], false)).toBe(64);
  });

  it("never folds History or Heading, however narrow", () => {
    expect(fold(40)).toEqual({ shown: ["history", "heading"], folded: ["inline", "blocks", "insert", "editors", "cleanup"] });
  });
});
