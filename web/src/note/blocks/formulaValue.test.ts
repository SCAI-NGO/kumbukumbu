// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";
import { withPrefix } from "./blockAt";
import { formulaValue, newFormula, outcome } from "./formulaValue";

describe("the formula's value is its text", () => {
  it("starts as the text it opened with, verbatim", () => {
    expect(formulaValue("\\frac12", vi.fn()).text).toBe("\\frac12");
  });

  it("takes the field's LaTeX on the user's input there, and the text as typed", () => {
    const report = vi.fn();
    const value = formulaValue("\\frac12", report);
    value.fromField("\\frac{1}{2}+1");
    expect(value.text).toBe("\\frac{1}{2}+1");
    expect(report).toHaveBeenLastCalledWith("\\frac{1}{2}+1");
    value.fromText("\\frac12 +  2");
    expect(value.text).toBe("\\frac12 +  2");
    expect(report).toHaveBeenLastCalledWith("\\frac12 +  2");
  });

  it("is no change when it is back to the text it opened with", () => {
    const report = vi.fn();
    const value = formulaValue("x", report);
    value.fromText("x+");
    value.fromText("x");
    expect(report).toHaveBeenLastCalledWith(null);
  });
});

/** The new formula for the selection between the two `‸` (one for a caret) in `marked`, and the note after Done with `latex`. */
function insert(marked: string, latex?: string) {
  const first = marked.indexOf("‸");
  const second = marked.indexOf("‸", first + 1);
  const source = marked.replaceAll("‸", "");
  const start = first;
  const end = second < 0 ? first : second - 1;
  const fresh = newFormula(source, start, end);
  const written = outcome(latex ?? null, fresh);
  return {
    kind: fresh.kind,
    latex: fresh.latex,
    note: written === null ? null : source.slice(0, fresh.start) + withPrefix(written, fresh.prefix) + source.slice(fresh.end),
  };
}

describe("a new formula", () => {
  it("on an empty line is a block, its fences on lines of their own", () => {
    expect(insert("Text\n‸\nMore", "x^2")).toEqual({ kind: "math-block", latex: "", note: "Text\n$$\nx^2\n$$\nMore" });
  });

  it("on an empty line of a quote keeps the quote on every line", () => {
    expect(insert("> Text\n> ‸\n> More", "a\\\\b").note).toBe("> Text\n> $$\n> a\\\\b\n> $$\n> More");
  });

  it("on a line of blanks only (a list item's next line) keeps them on every line, and at the very end is a block", () => {
    expect(insert("- Text\n  ‸", "x").note).toBe("- Text\n  $$\n  x\n  $$");
    expect(insert("‸", "x").note).toBe("$$\nx\n$$");
  });

  it("within text is inline, between dollars", () => {
    expect(insert("Area ‸ here", "x^2")).toEqual({ kind: "math-inline", latex: "", note: "Area $x^2$ here" });
    expect(insert("Area‸", "r").note).toBe("Area$r$");
  });

  it("takes a selection as its starting LaTeX, and writes it even unchanged", () => {
    expect(insert("Area ‸\\pi r^2‸ here")).toEqual({ kind: "math-inline", latex: "\\pi r^2", note: "Area $\\pi r^2$ here" });
  });

  it("from a selection of whole lines is a block", () => {
    expect(insert("Text\n‸a+b\n= c‸\nMore")).toEqual({ kind: "math-block", latex: "a+b\n= c", note: "Text\n$$\na+b\n= c\n$$\nMore" });
    expect(insert("> ‸a\n> b‸").note).toBe("> $$\n> a\n> b\n> $$");
  });

  it("ends its lines as the note's line does", () => {
    expect(insert("Text\r\n‸\r\nMore", "x").note).toBe("Text\r\n$$\r\nx\r\n$$\r\nMore");
  });

  it("trims an inline formula's LaTeX: a $ before a space is no maths", () => {
    expect(insert("Area ‸ here", " x ").note).toBe("Area $x$ here");
  });

  it("empty inserts nothing", () => {
    expect(insert("Area ‸ here", "").note).toBeNull();
    expect(insert("Area ‸ here").note).toBeNull();
    expect(insert("‸", "").note).toBeNull();
    expect(insert("Area ‸x‸ here", "").note).toBeNull();
  });
});

describe("an existing formula's outcome", () => {
  it("is the editor's", () => {
    expect(outcome(null)).toBeNull();
    expect(outcome("")).toBe("");
    expect(outcome("x")).toBe("x");
  });
});
