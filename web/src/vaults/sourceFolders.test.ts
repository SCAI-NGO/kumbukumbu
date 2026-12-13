// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { TreeFolder, TreeNote } from "../api/notes";
import { isSourceFolderPath, withoutSourceFolders } from "./sourceFolders";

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
