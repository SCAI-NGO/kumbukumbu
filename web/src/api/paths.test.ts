// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { fileKindOfEntry } from "./notes";
import { calendarUrl, crumbOf, fileKindOf, fileUrl, folderOf, isAttachment, isMarker, isSkillTextFile, markerOf, namesKnownFormat, noteUrl, pathFromRoute, publishableAsNote, shownPath, titleOf, untitledName, viewUrl } from "./paths";

describe("note paths", () => {
  it("puts a note into the URL one encoded segment at a time", () => {
    expect(noteUrl("/My Vault/a b/c%?#.md")).toBe("/notes/My%20Vault/a%20b/c%25%3F%23.md");
  });

  it("names a vault's calendar, at a week if given", () => {
    expect(calendarUrl("My Vault")).toBe("/calendar/My%20Vault");
    expect(calendarUrl("Work", "2026-W46")).toBe("/calendar/Work?week=2026-W46");
  });

  it("reads the path back from the route's decoded params", () => {
    expect(pathFromRoute("My Vault", "a b/c%?#.md")).toBe("/My Vault/a b/c%?#.md");
  });

  it("names a note by its file name without .md, and its place by vault and folders", () => {
    expect(titleOf("/Work/projects/plan.md")).toBe("plan");
    expect(crumbOf("/Work/projects/deep/plan.md")).toBe("Work / projects / deep");
    expect(folderOf("/Work/projects/plan.md")).toBe("/Work/projects");
    expect(folderOf("/Work/plan.md")).toBe("/Work");
  });

  it("picks the first free Untitled name in the folder", () => {
    expect(untitledName([])).toBe("Untitled.md");
    expect(untitledName(["plan.md"])).toBe("Untitled.md");
    expect(untitledName(["Untitled.md", "untitled 2.md", "Untitled 4.md"])).toBe("Untitled 3.md");
  });
});

describe("attachment paths", () => {
  it("tells attachments from notes by the extensions the server keeps, in any case", () => {
    expect(fileKindOf("/Work/shot.PNG")).toBe("image");
    expect(fileKindOf("/Work/a.jpeg")).toBe("image");
    expect(fileKindOf("/Work/report.pdf")).toBe("pdf");
    expect(fileKindOf("/Work/plan.md")).toBe("note");
    expect(fileKindOf("/Work/x.png/plan.md")).toBe("note");
    expect(isAttachment("/Work/x.webp")).toBe(true);
  });

  it("calls every other path that isn't a note a file, with or without an extension", () => {
    expect(fileKindOf("/Work/report.docx")).toBe("file");
    expect(fileKindOf("/Work/IMG_0001.HEIC")).toBe("file");
    expect(fileKindOf("/Work/Makefile")).toBe("file");
    expect(fileKindOf("/Work/v1.2/data.csv")).toBe("file");
    expect(fileKindOf("/Work/v1.2/plan.md")).toBe("note");
    expect(isAttachment("/Work/memo.docx")).toBe(true);
    expect(isAttachment("/Work/plan.md")).toBe(false);
  });

  it("a link's target names an attachment only by a format Kumbu² knows: anything else may be a note to create", () => {
    expect(namesKnownFormat("shot.png")).toBe(true);
    expect(namesKnownFormat("docs/report.PDF")).toBe(true);
    expect(namesKnownFormat("Project v1.2")).toBe(false);
    expect(namesKnownFormat("report.docx")).toBe(false);
    expect(namesKnownFormat("plan")).toBe(false);
  });

  it("calls an SVG an image, and inside a skill's folder a text file", () => {
    expect(fileKindOf("/Work/diagram.SVG")).toBe("image");
    expect(fileKindOf("/Skills/pdf/logo.svg")).toBe("text");
    expect(fileKindOf("/Work/_skills/x/logo.svg")).toBe("text");
  });

  it("keeps an attachment's extension in its title", () => {
    expect(titleOf("/Work/Screenshots/shot.png")).toBe("shot.png");
  });

  it("puts an attachment into the API's and the lightbox's URL one encoded segment at a time", () => {
    expect(fileUrl("My Vault", "a b/c#?.png")).toBe("/api/files/My%20Vault/a%20b/c%23%3F.png");
    expect(fileUrl("W", "x.pdf", "abc123")).toBe("/api/files/W/x.pdf?version=abc123");
    expect(viewUrl("/My Vault/a b/c#.png")).toBe("/view/My%20Vault/a%20b/c%23.png");
  });
});

describe("folder markers", () => {
  it("fileKindOf names a marker a folder and nothing else", () => {
    expect(fileKindOf("/Work/Drafts/.vaultkeep")).toBe("folder");
    expect(isMarker("/Work/Drafts/.vaultkeep")).toBe(true);
    expect(isAttachment("/Work/Drafts/.vaultkeep")).toBe(false);
    expect(fileKindOf("/Work/Drafts/x.vaultkeep")).toBe("file");
    expect(fileKindOf("/Work/Drafts/.VaultKeep")).toBe("file");
    expect(isMarker("/Work/.vaultkeep/plan.md")).toBe(false);
  });

  it("markerOf and shownPath", () => {
    expect(markerOf("/Work/Drafts")).toBe("Drafts/.vaultkeep");
    expect(markerOf("/Work/Drafts/2026")).toBe("Drafts/2026/.vaultkeep");
    expect(shownPath("/Work/Drafts/.vaultkeep")).toBe("/Work/Drafts/");
    expect(shownPath("/Work/plan.md")).toBe("/Work/plan.md");
  });
});

describe("text files of skill folders", () => {
  it.each([
    ["Skills", "pdf/scripts/run.py", true],
    ["Work", "_skills/x/LICENSE", true],
    ["Work", "run.py", false],
    ["Skills", "run.py", false],
    ["Work", "_skills/x/scripts", false],
    ["Work", "notes/_skills/x/a.py", false],
    ["Work", "_Skills/x/a.py", false],
    ["Work", "_skills/x/README.MD", false],
    ["Work", "_skills/x/Makefile", true],
    ["Work", "_skills/x/RUN.PY", true],
  ])("isSkillTextFile(%s, %s) is %s", (vault, path, expected) => expect(isSkillTextFile(vault, path)).toBe(expected));

  it("fileKindOf names such a file text when it is given the vault, and a file otherwise", () => {
    expect(fileKindOf("/Work/_skills/x/run.py", "Work")).toBe("text");
    expect(fileKindOf("/Skills/pdf/scripts/run.py", "Skills")).toBe("text");
    expect(fileKindOf("/Work/_skills/x/run.py")).toBe("text");
    expect(fileKindOf("/Work/_skills/x/run.py", "Elsewhere")).toBe("file");
    expect(fileKindOf("/Work/run.py", "Work")).toBe("file");
    expect(fileKindOf("/Work/_skills/x/shot.png", "Work")).toBe("image");
    expect(isAttachment("/Work/_skills/x/run.py")).toBe(true);
    expect(isAttachment("/Work/run.py")).toBe(true);
    expect(isAttachment("/Skills/pdf/scripts/run.py")).toBe(true);
  });
});

describe("tree entries", () => {
  it.each([
    ["note", "note"],
    ["image", "image"],
    ["pdf", "pdf"],
    ["text", "text"],
    ["file", "file"],
    ["something new", "note"],
  ])("a server kind %s is a %s", (kind, expected) => expect(fileKindOfEntry({ kind })).toBe(expected));
});

describe("publishableAsNote", () => {
  const vault = (kind?: string) => ({ name: "V", kind }) as Parameters<typeof publishableAsNote>[0];
  it("is true for a note of her own vault, false for skills and Wikipedia vaults, which never leave her Kumbu²", () => {
    expect(publishableAsNote(vault(), "/V/a.md")).toBe(true);
    expect(publishableAsNote(vault("skills"), "/V/a.md")).toBe(false);
    expect(publishableAsNote(vault("wikipedia"), "/V/a.md")).toBe(false);
  });
});
