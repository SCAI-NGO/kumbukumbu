// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { emptyHeadingCaret, folderTemplateOf, isFolderTemplate, newNoteText, periodNoteText, periodTemplate, periodTitle } from "./newFromTemplate";
import { templatePaths } from "./templates";
import type { TreeFolder } from "../api/notes";

// Thursday 2026-11-19, 14:05 in Vienna.
const at = { now: new Date("2026-11-19T13:05:09Z"), zone: "Europe/Vienna", language: "en" };

const note = (path: string) => ({ path, name: path.slice(path.lastIndexOf("/") + 1), version: "v1", kind: "note" }) as TreeFolder["notes"][number];
const folder = (path: string, notes: string[], folders: TreeFolder[] = []) => ({ path, name: path.slice(path.lastIndexOf("/") + 1), notes: notes.map(note), folders }) as TreeFolder;

describe("a folder's default template", () => {
  it("is the note _template.md in it, in any case", () => {
    expect(isFolderTemplate("/Work/Meetings/_template.md")).toBe(true);
    expect(isFolderTemplate("/Work/Meetings/_Template.md")).toBe(true);
    expect(isFolderTemplate("/Work/Meetings/template.md")).toBe(false);
    expect(isFolderTemplate("/Work/Meetings/_template.md.png")).toBe(false);
  });

  it("is found in the folder itself only, not above it", () => {
    const root = folder("/Work", ["/Work/_template.md"], [folder("/Work/Meetings", ["/Work/Meetings/_template.md", "/Work/Meetings/Kick-off.md"]), folder("/Work/Plans", ["/Work/Plans/A.md"])]);
    expect(folderTemplateOf(root, "/Work/Meetings")).toBe("/Work/Meetings/_template.md");
    expect(folderTemplateOf(root, "/Work")).toBe("/Work/_template.md");
    expect(folderTemplateOf(root, "/Work/Plans")).toBeNull();
    expect(folderTemplateOf(root, "/Work/Nowhere")).toBeNull();
  });

  it("is never offered among the templates to insert", () => {
    const root = folder("/Work", [], [folder("/Work/Templates", ["/Work/Templates/Daily.md", "/Work/Templates/_template.md"])]);
    expect(templatePaths(root, "Work", "/Work/x.md")).toEqual(["/Work/Templates/Daily.md"]);
  });
});

describe("newNoteText", () => {
  it("starts with an empty heading for the title, then the template's body filled in", () => {
    expect(newNoteText("Met on {{date}}\n\n## Notes\n", at)).toBe("# \n\nMet on 2026-11-19\n\n## Notes\n");
  });

  it("keeps the template's own first heading, its {{title}} left empty to be typed", () => {
    expect(newNoteText("# {{title}}\n\nAgenda\n", at)).toBe("# \n\nAgenda\n");
    expect(newNoteText("\n# Weekly review\n", at)).toBe("\n# Weekly review\n");
  });

  it("takes the template's properties, filled in, above the heading", () => {
    expect(newNoteText("---\ntype: meeting\ncreated: {{date}}\n---\nAttendees:\n", at)).toBe("---\ntype: meeting\ncreated: 2026-11-19\n---\n# \n\nAttendees:\n");
  });

  it("is a heading alone for an empty template", () => {
    expect(newNoteText("", at)).toBe("# ");
  });
});

describe("emptyHeadingCaret", () => {
  it("is after the `# ` of an empty first heading, below the properties", () => {
    expect(emptyHeadingCaret("# ")).toBe(2);
    expect(emptyHeadingCaret("# \n\nAgenda\n")).toBe(2);
    expect(emptyHeadingCaret("---\ntype: meeting\n---\n# \n\nAttendees:\n")).toBe(24);
  });

  it("is none where the heading has a title, or the note starts otherwise", () => {
    expect(emptyHeadingCaret("# Plan\n")).toBeNull();
    expect(emptyHeadingCaret("Text\n# \n")).toBeNull();
    expect(emptyHeadingCaret("")).toBeNull();
  });
});

describe("day and week notes from the vault's templates", () => {
  it("are Templates/Daily.md and Templates/Weekly.md", () => {
    expect(periodTemplate("Work", "today")).toBe("/Work/Templates/Daily.md");
    expect(periodTemplate("Work", "this-week")).toBe("/Work/Templates/Weekly.md");
  });

  it("are named as the calendar names them, in the person's zone", () => {
    expect(periodTitle("today", at.now, at.zone)).toBe("2026-11-19");
    expect(periodTitle("this-week", at.now, at.zone)).toBe("2026-W47");
    // Past midnight in Vienna, still the day before in New York.
    const late = new Date("2026-11-19T23:30:00Z");
    expect(periodTitle("today", late, "Europe/Vienna")).toBe("2026-11-20");
    expect(periodTitle("today", late, "America/New_York")).toBe("2026-11-19");
    // ISO weeks: 1 January 2027 is in week 53 of 2026.
    expect(periodTitle("this-week", new Date("2027-01-01T12:00:00Z"), "Europe/Vienna")).toBe("2026-W53");
  });

  it("fill the template with the note's name as its title, without a heading of their own", () => {
    expect(periodNoteText("---\ntags: [daily]\n---\n# {{title}}\n\n{{date:dddd}}\n", "2026-11-19", at)).toBe("---\ntags:\n  - daily\n---\n# 2026-11-19\n\nThursday\n");
    expect(periodNoteText("## Log\n", "2026-11-19", at)).toBe("## Log\n");
  });
});
