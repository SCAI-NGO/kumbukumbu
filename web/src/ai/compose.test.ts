// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { accepted, acceptedOn, bodyOf, languageOf, newNoteName, newNoteText, selectable } from "./compose";

const note = "---\ntags: [work]\nwhen: 2026-12-12\n---\n# Lindenhof\n\nwe met teh team.\n";

describe("Accept's text per mode (spec §8.3)", () => {
  it("replaces the body and keeps the frontmatter as it was", () => {
    expect(accepted("replace", note, "# Lindenhof\n\nWe met the team.\n")).toBe("---\ntags: [work]\nwhen: 2026-12-12\n---\n# Lindenhof\n\nWe met the team.\n");
  });

  it("replaces a note without frontmatter whole", () => {
    expect(accepted("replace", "teh text", "\n\nThe text.")).toBe("The text.\n");
  });

  it("puts a summary on top of the body, a rule between", () => {
    expect(accepted("insert", note, "## Summary\n\nA meeting.")).toBe("---\ntags: [work]\nwhen: 2026-12-12\n---\n## Summary\n\nA meeting.\n\n---\n\n# Lindenhof\n\nwe met teh team.\n");
  });

  it("sets no properties, and keeps a block the result starts with as text: it may be the person's own lines", () => {
    const list = "---\nWhen: Monday\n- milk\n---\n\nText";
    expect(accepted("replace", "When: Monday\n- milk\n\nteh text", list)).toBe(`\n${list}\n`);
    expect(accepted("replace", note, list)).toBe(`---\ntags: [work]\nwhen: 2026-12-12\n---\n${list}\n`);
    expect(accepted("insert", "Text", list)).toBe(`\n${list}\n\n---\n\nText`);
    expect(newNoteText("Klingon", list)).toBe(`\n${list}\n`);
    expect(newNoteText("Deutsch", list)).toBe(`---\nlang: de\n---\n${list}\n`);
  });

  it("keeps the line endings of a frontmatter written with CRLF", () => {
    expect(accepted("replace", "---\r\na: 1\r\n---\r\nold", "new")).toBe("---\r\na: 1\r\n---\r\nnew\n");
  });

  it("knows the body the run was sent", () => {
    expect(bodyOf(note)).toBe("# Lindenhof\n\nwe met teh team.\n");
    expect(bodyOf("---\nunclosed")).toBe("---\nunclosed");
  });
});

describe("a translation's new note (spec §8.4)", () => {
  it("is named after the original and the target, beside it, numbered when taken", () => {
    expect(newNoteName("/Work/Meetings/Lindenhof.md", "English", 1)).toBe("/Work/Meetings/Lindenhof (English).md");
    expect(newNoteName("/Work/Meetings/Lindenhof.md", "English", 2)).toBe("/Work/Meetings/Lindenhof (English) 2.md");
    // A target can't make a folder.
    expect(newNoteName("/Work/Lindenhof.md", "  plain/simple\\English ", 1)).toBe("/Work/Lindenhof (plain-simple-English).md");
  });

  it("says its language where the target is one of the interface's, by name or code", () => {
    expect(languageOf("Deutsch")).toBe("de");
    expect(languageOf("english")).toBe("en");
    expect(languageOf("pt-br")).toBe("pt-BR");
    expect(languageOf("Wiener Dialekt")).toBeNull();
    expect(newNoteText("Français", "# Bonjour")).toBe("---\nlang: fr\n---\n# Bonjour\n");
    expect(newNoteText("Wiener Dialekt", "# Servus\n\n")).toBe("# Servus\n");
  });
});

describe("a result on a selection (deepened AI actions spec §1)", () => {
  const range = (content: string, text: string) => ({ from: content.indexOf(text), to: content.indexOf(text) + text.length });

  it("replaces the range alone and keeps the white space around its text", () => {
    expect(acceptedOn(range(note, "we met teh team.\n"), note, "\nWe met the team.\n\n")).toBe("---\ntags: [work]\nwhen: 2026-12-12\n---\n# Lindenhof\n\nWe met the team.\n");
    expect(acceptedOn(range("a\n  - teh\nb", "  - teh"), "a\n  - teh\nb", "- the")).toBe("a\n  - the\nb");
  });

  it("loses nothing of a range that starts with a rule", () => {
    const content = "# T\n\nintro\n\n---\n\n- teh one\n- two\n\n---\n\nend\n";
    const from = content.indexOf("---");
    expect(acceptedOn({ from, to: content.length }, content, "---\n\n- the one\n- two\n\n---\n\nend")).toBe(content.replace("teh", "the"));
    expect(acceptedOn({ from, to: content.indexOf("\n\nend") }, content, "---\n\n- the one\n- two\n\n---")).toBe(content.replace("teh", "the"));
  });

  it("never gives the note properties", () => {
    expect(acceptedOn({ from: 0, to: 3 }, "teh rest", "---\nglossary: true\n---\nThe")).toBe("\n---\nglossary: true\n---\nThe rest");
    // An opening line whose closing one stands further down in the note.
    expect(acceptedOn({ from: 0, to: 3 }, "teh\n---\nrest", "---\nglossary: true")).toBe("\n---\nglossary: true\n---\nrest");
  });

  it("is offered below the properties, for a range that holds text", () => {
    const body = note.indexOf("# Lindenhof");
    expect(selectable(note, body, body + 3)).toBe(true);
    expect(selectable(note, body - 1, body + 3)).toBe(false);
    expect(selectable(note, body, body)).toBe(false);
    expect(selectable("a\n\n\nb", 1, 4)).toBe(false);
  });
});
