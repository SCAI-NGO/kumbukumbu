// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { hasArticle, type TreeFolder, type TreeNote } from "./notes";

const note = (path: string, extra: Partial<TreeNote> = {}): TreeNote => ({ name: path.split("/").at(-1)!, path, size: 1, kind: "note", mediaType: "text/markdown", ...extra });
const folder = (path: string, notes: TreeNote[], folders: TreeFolder[] = []): TreeFolder => ({ name: path.split("/").at(-1)!, path, notes, folders });

it("finds a Wikipedia article anywhere below, for Wikipedia's Update articles", () => {
  expect(hasArticle(folder("/W", [], [folder("/W/P", [note("/W/P/Schiller.md", { source: true, external: "wikipedia" })])]))).toBe(true);
  // A server before Zotero named no type: its articles were Wikipedia's.
  expect(hasArticle(folder("/W", [note("/W/Schiller.md", { source: true })]))).toBe(true);
});

it("doesn't count Zotero items or her own notes", () => {
  expect(hasArticle(folder("/W", [note("/W/Attention.md", { source: true, external: "zotero" }), note("/W/Plan.md")]))).toBe(false);
});
