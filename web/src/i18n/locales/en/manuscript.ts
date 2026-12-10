// SPDX-License-Identifier: AGPL-3.0-or-later
export default {
  title: "Manuscript",
  print: "Print or save as PDF…",
  word: "Export as Word…",
  loading: "Reading the notes…",
  noFolder: "This folder is no longer there.",
  tooMany: "This folder holds {{count}} notes, more than the {{most}} a manuscript compiles. Compile a smaller folder, or name the chapters in a compile: list.",
  listTooLong: "A manuscript compiles at most {{most}} notes: the rest of the compile: list is left out.",
  orderTree: "In the tree's order. A note here with a compile: list in its properties sets the order instead.",
  orderListed: "In the order of this folder's compile: list.",
  missing: "Not found in this folder: {{names}}",
  empty: "There are no notes to compile here.",
} as const;
