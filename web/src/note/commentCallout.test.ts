// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { commentTitle, commentToggle, insertComment } from "./commentCallout";

describe("commentTitle", () => {
  it("quotes the commented text on one line", () => {
    expect(commentTitle("  ran at 690 °C\nfor six hours ")).toBe('"ran at 690 °C for six hours"');
  });

  it("cuts it to 60 characters with an ellipsis", () => {
    const long = "a".repeat(59) + "bc";
    expect(commentTitle(long)).toBe(`"${"a".repeat(59)}b…"`);
    expect(commentTitle("a".repeat(60))).toBe(`"${"a".repeat(60)}"`);
    // Characters, not UTF-16 units: an emoji isn't cut in half.
    expect(commentTitle("😀".repeat(61))).toBe(`"${"😀".repeat(60)}…"`);
  });

  it("is empty without a selection", () => {
    expect(commentTitle(" \n ")).toBe("");
  });
});

describe("insertComment", () => {
  const note = ["# Pump", "", "The pump ran at 690 °C", "for six hours.", "", "Next."].join("\n");

  it("writes the callout after the block's end line, with a blank line before and after", () => {
    expect(insertComment(note, 4, '"ran at 690 °C"', "Is that the hot side?\n\n@bob, could you check?")).toBe(
      ["# Pump", "", "The pump ran at 690 °C", "for six hours.", "", '> [!comment] "ran at 690 °C"', "> Is that the hot side?", ">", "> @bob, could you check?", "", "Next."].join("\n"),
    );
  });

  it("adds the blank line after when the next line isn't blank, and none at the note's end", () => {
    expect(insertComment("Para\nNext", 1, "", "Hm")).toBe("Para\n\n> [!comment]\n> Hm\n\nNext");
    expect(insertComment("Para\n", 1, "", "Hm")).toBe("Para\n\n> [!comment]\n> Hm\n");
    expect(insertComment("Para", 1, "", "Hm")).toBe("Para\n\n> [!comment]\n> Hm");
  });

  it("keeps the note's line endings", () => {
    expect(insertComment("Para\r\n\r\nNext\r\n", 1, "", "a\nb")).toBe("Para\r\n\r\n> [!comment]\r\n> a\r\n> b\r\n\r\nNext\r\n");
  });
});

describe("commentToggle", () => {
  it("folds an open comment and unfolds a resolved one", () => {
    expect(commentToggle("x\n> [!comment] \"a\"\n> b", 2)).toBe("x\n> [!comment]- \"a\"\n> b");
    expect(commentToggle("> [!Comment]-\n> b", 1)).toBe("> [!Comment]\n> b");
    expect(commentToggle("> [!comment]+ t", 1)).toBe("> [!comment]- t");
    expect(commentToggle("> > [!comment]", 1)).toBe("> > [!comment]-");
  });

  it("is null on any other line", () => {
    expect(commentToggle("> [!note] a", 1)).toBeNull();
    expect(commentToggle("[!comment] a", 1)).toBeNull();
    expect(commentToggle("> [!comment]", 2)).toBeNull();
  });
});
