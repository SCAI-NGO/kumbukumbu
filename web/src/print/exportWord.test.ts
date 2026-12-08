// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { fileName, usesLetter, wordTitle } from "./exportWord";

describe("Export as Word", () => {
  it("titles the document by the note's title property, else its name", () => {
    expect(wordTitle("plan", "---\ntitle: The Plan\ntags: [a]\n---\n# Body")).toBe("The Plan");
    expect(wordTitle("plan", "---\ntitle: \"\"\n---\nBody")).toBe("plan");
    expect(wordTitle("plan", "# Body")).toBe("plan");
    expect(wordTitle("plan", null)).toBe("plan");
  });

  it("takes US Letter in the United States and Canada, A4 elsewhere", () => {
    expect(["en-US", "fr-CA", "en-GB", "de-AT", "en", "pt-BR"].map((l) => usesLetter(l))).toEqual([true, true, false, false, false, false]);
  });

  it("names the file after the title, without what file systems refuse", () => {
    expect(fileName('Q3: "plan" / draft')).toBe("Q3 plan draft.docx");
    expect(fileName("///")).toBe("Note.docx");
  });
});
