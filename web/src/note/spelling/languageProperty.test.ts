// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { languagesEdit, noteLanguages, withLanguages } from "./languageProperty";

describe("the note's languages in its frontmatter", () => {
  it("are read from lang as a list or one value, a code that isn't one left out", () => {
    expect(noteLanguages("---\nlang: [de, en]\n---\nText")).toEqual(["de", "en"]);
    expect(noteLanguages("---\nlang:\n  - de-AT\n  - en\n---\n")).toEqual(["de-AT", "en"]);
    expect(noteLanguages("---\nlang: fr\n---\n")).toEqual(["fr"]);
    expect(noteLanguages('---\nlang: [de, "x onclick"]\n---\n')).toEqual(["de"]);
    expect(noteLanguages("---\ntitle: x\n---\n")).toBeNull();
    expect(noteLanguages("Text")).toBeNull();
  });

  it("are written as lang: [de, en], replacing what was there and leaving every other line", () => {
    expect(withLanguages("---\ntitle: x\nlang:\n  - fr\ntags: [a]\n---\nText", ["de", "en"])).toBe("---\ntitle: x\nlang: [de, en]\ntags: [a]\n---\nText");
    expect(withLanguages("---\ntitle: x\n---\nText", ["de"])).toBe("---\ntitle: x\nlang: [de]\n---\nText");
    expect(withLanguages("Text", ["de", "en"])).toBe("---\nlang: [de, en]\n---\nText");
    expect(withLanguages("﻿---\r\ntitle: x\r\n---\r\nText", ["en"])).toBe("﻿---\r\ntitle: x\r\nlang: [en]\r\n---\r\nText");
  });

  it("are taken away again, back to detecting", () => {
    expect(withLanguages("---\ntitle: x\nlang: [de, en]\n---\nText", null)).toBe("---\ntitle: x\n---\nText");
    expect(withLanguages("Text", null)).toBe("Text");
  });

  it("are not written into a frontmatter that can't be read", () => {
    expect(withLanguages("---\nmap:\n  nested: 1\n---\nText", ["de"])).toBeNull();
  });
});

describe("the edit that writes them", () => {
  it("changes only the frontmatter's lines, the selection moving with the text after them", () => {
    const value = "---\ntitle: x\n---\nText";
    const caret = value.indexOf("Text") + 2;
    const edit = languagesEdit(value, ["de", "en"], caret, caret)!;
    expect(edit.start).toBeGreaterThanOrEqual(value.indexOf("---", 1) - 1);
    expect(value.slice(0, edit.start) + edit.text + value.slice(edit.end)).toBe("---\ntitle: x\nlang: [de, en]\n---\nText");
    expect([edit.selStart, edit.selEnd]).toEqual([caret + 15, caret + 15]);
    expect(languagesEdit(value, null, caret, caret)).toBeNull();
    expect(languagesEdit("---\nmap:\n  a: 1\n---\n", ["de"], 0, 0)).toBeNull();
  });
});
