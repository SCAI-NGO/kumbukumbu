// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { TreeFolder, TreeNote } from "../api/notes";
import { isSourceFolderPath, withoutSourceFolders, zoteroNoteOf, zoteroPdfOf } from "./sourceFolders";

describe("isSourceFolderPath", () => {
  it("is true below a source's folder, wherever it lies in the vault", () => {
    expect(isSourceFolderPath("/Work/.wikipedia/Schiller/Portrait.jpg")).toBe(true);
    expect(isSourceFolderPath("/Work/Poets/.wikipedia/Schiller/Portrait.jpg")).toBe(true);
    expect(isSourceFolderPath("/Work/.zotero/Paper/Paper.pdf")).toBe(true);
    expect(isSourceFolderPath("/Work/.wikipedia")).toBe(true);
  });

  it("is false for everything else, a vault of that name and similar names included", () => {
    expect(isSourceFolderPath("/Work/Poets/Schiller.md")).toBe(false);
    expect(isSourceFolderPath("/Work/wikipedia/pic.jpg")).toBe(false);
    expect(isSourceFolderPath("/Work/.wikipedia.md")).toBe(false);
    expect(isSourceFolderPath("/Work/notes.wikipedia/pic.jpg")).toBe(false);
    expect(isSourceFolderPath("/.wikipedia/Plan.md")).toBe(false);
  });
});

const note = (path: string, kind = "note"): TreeNote => ({ name: path.split("/").at(-1)!, path, size: 10, kind, mediaType: kind === "image" ? "image/jpeg" : "text/markdown" });
const folder = (path: string, folders: TreeFolder[], notes: TreeNote[]): TreeFolder => ({ name: path.split("/").at(-1)!, path, folders, notes });

describe("withoutSourceFolders", () => {
  it("drops the source folders with their files, keeping the rest as it is", () => {
    const root = folder(
      "/Work",
      [folder("/Work/.wikipedia", [folder("/Work/.wikipedia/Schiller", [], [note("/Work/.wikipedia/Schiller/Portrait.jpg", "image")])], []), folder("/Work/Poets", [], [note("/Work/Poets/Goethe.md")])],
      [note("/Work/Schiller.md")],
    );
    const shown = withoutSourceFolders(root);
    expect(shown.folders.map((f) => f.path)).toEqual(["/Work/Poets"]);
    expect(shown.notes.map((n) => n.path)).toEqual(["/Work/Schiller.md"]);
    expect(shown.folders[0]).toBe(root.folders[1]);
  });

  it("returns the tree itself when it holds none", () => {
    const root = folder("/Work", [folder("/Work/Poets", [], [])], [note("/Work/Schiller.md")]);
    expect(withoutSourceFolders(root)).toBe(root);
  });
});

describe("a Zotero item's PDF", () => {
  it("lies in the note's Zotero folder, named as the note", () => {
    expect(zoteroPdfOf("/Work/Papers/Attention.md")).toBe("/Work/Papers/.zotero/Attention/Attention.pdf");
    expect(zoteroNoteOf("/Work/Papers/.zotero/Attention/Attention.pdf")).toBe("/Work/Papers/Attention.md");
  });

  it("is no other file of a source's folder", () => {
    expect(zoteroNoteOf("/Work/Papers/.zotero/Attention/Other.pdf")).toBeNull();
    expect(zoteroNoteOf("/Work/Papers/.wikipedia/Attention/Attention.pdf")).toBeNull();
    expect(zoteroNoteOf("/Work/Papers/Attention.pdf")).toBeNull();
  });

  it("is nested under its note, and the Zotero folder isn't shown", () => {
    const pdf = note("/Work/.zotero/Attention/Attention.pdf", "pdf");
    const item = { ...note("/Work/Attention.md"), source: true, external: "zotero" };
    const root = folder("/Work", [folder("/Work/.zotero", [folder("/Work/.zotero/Attention", [], [pdf])], [])], [item, note("/Work/Plan.md")]);
    const shown = withoutSourceFolders(root);
    expect(shown.folders).toEqual([]);
    expect(shown.notes.map((n) => [n.path, n.pdf?.path])).toEqual([
      ["/Work/Attention.md", "/Work/.zotero/Attention/Attention.pdf"],
      ["/Work/Plan.md", undefined],
    ]);
  });

  it("isn't nested under a note no source wrote", () => {
    const pdf = note("/Work/.zotero/Attention/Attention.pdf", "pdf");
    const root = folder("/Work", [folder("/Work/.zotero", [folder("/Work/.zotero/Attention", [], [pdf])], [])], [note("/Work/Attention.md")]);
    expect(withoutSourceFolders(root).notes[0]!.pdf).toBeUndefined();
  });
});
