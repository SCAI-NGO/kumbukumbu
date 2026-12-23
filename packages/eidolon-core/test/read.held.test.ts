// SPDX-License-Identifier: LGPL-3.0-or-later
// The tree and the words search over a host's own store: no SealedMirror, no casts.
import { expect, test } from "vitest";
import { MirrorSearch, treeOf, type ReadableVault } from "../src/read";

const notes: Record<string, string> = { "Places/Harbour.md": "The third pier burnt down.", "Ada.md": "She builds boats." };
const vault: ReadableVault = {
  id: "v1",
  name: "Story",
  list: () => Object.entries(notes).map(([path, text]) => ({ path, local: { version: text, size: text.length, mtime: 0 } })),
  removedHere: () => false,
  bytes: async (path) => (path in notes ? new TextEncoder().encode(notes[path]) : null),
};

test("a vault from a host's own store has a tree and is searched", async () => {
  const { root } = treeOf(vault, "Story");
  expect(root.folders.map((f) => f.path)).toEqual(["/Story/Places"]);
  expect(root.notes.map((n) => n.path)).toEqual(["/Story/Ada.md"]);
  expect((await new MirrorSearch({ held: () => [vault] }).find("pier", { max: 5 })).map((h) => h.path)).toEqual(["/Story/Places/Harbour.md"]);
});
