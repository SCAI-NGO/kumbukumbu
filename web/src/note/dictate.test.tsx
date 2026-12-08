// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { source, SourceField } from "../test/source";
import type { SourceArea } from "./sourceArea";
import { dictatedEdit, insertDictated } from "./dictate";

afterEach(cleanup);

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

  it("is typed into the editor at its caret", () => {
    const area = createRef<SourceArea>();
    render(<SourceField area={area} value={"First.\nSecond"} onChange={() => {}} />);
    const s = source();
    s.setSelectionRange(13, 13);
    insertDictated(area.current!, "sentence.");
    expect(s.value).toBe("First.\nSecond sentence.");
    expect(s.selectionStart).toBe(23);
  });
});
