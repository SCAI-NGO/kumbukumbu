// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { moveLines } from "./moveLines";
import type { Edit } from "./textEdit";

/** `text` with `|` as the caret, or `«` … `»` as the selection. */
function at(text: string) {
  const caret = text.includes("«") ? -1 : text.indexOf("|");
  if (caret >= 0) return { value: text.slice(0, caret) + text.slice(caret + 1), start: caret, end: caret };
  const open = text.indexOf("«");
  const close = text.indexOf("»");
  return { value: text.slice(0, open) + text.slice(open + 1, close) + text.slice(close + 1), start: open, end: close - 1 };
}

/** The edit applied, in the same notation. */
function shown(value: string, edit: Edit | null) {
  if (!edit) return null;
  const after = value.slice(0, edit.start) + edit.text + value.slice(edit.end);
  if (edit.selStart === edit.selEnd) return after.slice(0, edit.selStart) + "|" + after.slice(edit.selStart);
  return after.slice(0, edit.selStart) + "«" + after.slice(edit.selStart, edit.selEnd) + "»" + after.slice(edit.selEnd);
}

const move = (text: string, by: -1 | 1) => {
  const { value, start, end } = at(text);
  return shown(value, moveLines(value, start, end, by));
};

describe("moving lines with Alt+↑ and Alt+↓", () => {
  it("swaps the caret's line with the one above or below, the caret going with it", () => {
    expect(move("one\ntw|o\nthree", -1)).toBe("tw|o\none\nthree");
    expect(move("one\ntw|o\nthree", 1)).toBe("one\nthree\ntw|o");
  });

  it("moves every line the selection touches, a selection ending at a line's start not taking that line", () => {
    expect(move("a\n«b\nc»\nd", 1)).toBe("a\nd\n«b\nc»");
    expect(move("a\n«b\n»c\nd", -1)).toBe("«b\n»a\nc\nd");
  });

  it("moves nothing past the first or the last line", () => {
    expect(move("on|e\ntwo", -1)).toBeNull();
    expect(move("one\ntw|o", 1)).toBeNull();
  });

  it("moves a list item with its children past its sibling and the sibling's children", () => {
    const list = "- a\n  - a1\n- |b\n  - b1\n  - b2\n- c";
    expect(move(list, -1)).toBe("- |b\n  - b1\n  - b2\n- a\n  - a1\n- c");
    expect(move(list, 1)).toBe("- a\n  - a1\n- c\n- |b\n  - b1\n  - b2");
  });

  it("keeps a child among its siblings, and moves it out past its parent only as a line", () => {
    expect(move("- a\n  - |a1\n  - a2\n- b", 1)).toBe("- a\n  - a2\n  - |a1\n- b");
    expect(move("- a\n  - |a1\n  - a2\n- b", -1)).toBe("  - |a1\n- a\n  - a2\n- b");
  });

  it("takes a numbered or a task item as one too, a continuation line of it included", () => {
    expect(move("1. one\n2. |two\n   more of two\n3. three", -1)).toBe("2. |two\n   more of two\n1. one\n3. three");
    expect(move("- [ ] |a\n- [x] b", 1)).toBe("- [x] b\n- [ ] |a");
  });

  it("swaps an item with a line that isn't one", () => {
    expect(move("Intro\n- |a\n  - a1", -1)).toBe("- |a\n  - a1\nIntro");
  });
});
