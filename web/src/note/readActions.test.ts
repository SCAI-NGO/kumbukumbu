// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { formulaOffset, sectionLink, sectionText, tableCopy } from "./readActions";

const world = ["### Die Welt", "", "bla", "", "#### Sterne", "", "stars", "", "#### Planeten", "", "planets", "", "### Next", "", "more"].join("\n");

describe("sectionText", () => {
  it("takes the heading's subsections along, up to the next heading of the same or a higher level", () => {
    expect(sectionText(world, 1)).toBe(["### Die Welt", "", "bla", "", "#### Sterne", "", "stars", "", "#### Planeten", "", "planets"].join("\n"));
  });

  it("takes only its own text for a heading with no subsections", () => {
    expect(sectionText(world, 5)).toBe(["#### Sterne", "", "stars"].join("\n"));
  });

  it("runs to the note's end for the last section, and counts lines with the front matter", () => {
    const note = ["---", "a: 1", "---", "# Only", "text", ""].join("\n");
    expect(sectionText(note, 4)).toBe("# Only\ntext");
  });

  it("ignores a heading inside fenced code", () => {
    const note = ["## A", "```", "## not one", "```", "## B"].join("\n");
    expect(sectionText(note, 1)).toBe(["## A", "```", "## not one", "```"].join("\n"));
  });

  it("leaves out the comments the view hides", () => {
    const note = ["## A", "seen %%hidden%% too", "%%", "all hidden", "%%", "end"].join("\n");
    expect(sectionText(note, 1)).toBe(["## A", "seen  too", "end"].join("\n"));
  });

  it("is null for a line with no heading", () => {
    expect(sectionText(world, 3)).toBeNull();
  });
});

describe("sectionLink", () => {
  it("links the heading by its text where it is the only one so named", () => {
    expect(sectionLink(world, 5, "[[Plan]]")).toBe("[[Plan#Sterne]]");
  });

  it("names the headings above one whose text the note has twice, as Obsidian reads a path", () => {
    const note = ["# One", "## Notes", "# Two", "## Notes"].join("\n");
    expect(sectionLink(note, 4, "[[Plan]]")).toBe("[[Plan#Two#Notes]]");
    expect(sectionLink(note, 2, "[[Folder/Plan]]")).toBe("[[Folder/Plan#One#Notes]]");
  });

  it("writes the heading as a link holds it", () => {
    expect(sectionLink("## C\\# notes | x", 1, "[[Plan]]")).toBe("[[Plan#C notes x]]");
  });

  it("links the note itself from its first H1, its title, and a later H1 by its text", () => {
    const note = ["# Test", "Some words.", "## Notes", "# Later"].join("\n");
    expect(sectionLink(note, 1, "[[Test]]")).toBe("[[Test]]");
    expect(sectionLink(note, 4, "[[Test]]")).toBe("[[Test#Later]]");
    expect(sectionLink(["## Intro", "# Test"].join("\n"), 2, "[[Test]]")).toBe("[[Test]]");
  });
});

describe("tableCopy", () => {
  const note = ["text", "", "| Item | Price |", "| --- | ---: |", "| Tea | 3.5 |", "| Cake | 4 |", "", "after"].join("\n");

  it("copies the table as the note writes it", () => {
    expect(tableCopy(note, 3)?.markdown).toBe(["| Item | Price |", "| --- | ---: |", "| Tea | 3.5 |", "| Cake | 4 |"].join("\n"));
  });

  it("copies it as CSV with the delimiter given", () => {
    expect(tableCopy(note, 3)?.csv(",")).toBe("Item,Price\r\nTea,3.5\r\nCake,4");
  });

  it("is null where no table starts", () => {
    expect(tableCopy(note, 1)).toBeNull();
  });
});

describe("formulaOffset", () => {
  it("finds an inline formula by its LaTeX among the block's lines, the nth of the same", () => {
    const note = ["# T", "", "$a$ and $b$ and $a$", "", "$a$"].join("\n");
    expect(formulaOffset(note, 3, 3, "a", 0)).toBe(note.indexOf("$a$") + 1);
    expect(formulaOffset(note, 3, 3, "a", 1)).toBe("# T\n\n$a$ and $b$ and ".length + 1);
    expect(formulaOffset(note, 3, 3, "b", 0)).toBe(note.indexOf("$b$") + 1);
  });

  it("finds a display", () => {
    const note = ["# T", "", "$$", "x^2", "$$"].join("\n");
    expect(formulaOffset(note, 3, 5, "x^2", 0)).toBe(note.indexOf("x^2"));
  });

  it("is null where the LaTeX isn't in those lines", () => {
    expect(formulaOffset("$a$", 1, 1, "z", 0)).toBeNull();
  });
});
