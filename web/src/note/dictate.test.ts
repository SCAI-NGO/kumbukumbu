// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";
import { dictatedEdit, insertDictated } from "./dictate";

describe("a dictated passage at the caret", () => {
  it("goes in as it is at the start, after whitespace and at a line's start", () => {
    expect(dictatedEdit("", 0, 0, "Hello.").text).toBe("Hello.");
    expect(dictatedEdit("One. ", 5, 5, "Two.").text).toBe("Two.");
    expect(dictatedEdit("One.\n", 5, 5, "Two.").text).toBe("Two.");
  });

  it("gets a space where it would glue to the text before it", () => {
    expect(dictatedEdit("One.", 4, 4, "Two.")).toEqual({ start: 4, end: 4, text: " Two.", selStart: 9, selEnd: 9 });
  });

  it("takes the selection's place, the caret after it", () => {
    expect(dictatedEdit("One old.", 4, 8, "Two.")).toEqual({ start: 4, end: 8, text: "Two.", selStart: 8, selEnd: 8 });
  });

  it("is typed into the textarea at its caret", () => {
    const area = document.createElement("textarea");
    document.body.append(area);
    area.value = "First.\nSecond";
    area.setSelectionRange(13, 13);
    const onChange = vi.fn();
    insertDictated(area, "sentence.", onChange);
    expect(area.value).toBe("First.\nSecond sentence.");
    expect(area.selectionStart).toBe(23);
    area.remove();
  });
});
