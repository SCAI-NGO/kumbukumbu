// SPDX-License-Identifier: AGPL-3.0-or-later
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import type { TreeFolder, TreeNote } from "../api/notes";
import { compileListOf, compileNoteOf, escapeTitle, notesBelow, opensWithTitle, remarkShiftHeadings, resolveCompile, treeEntries } from "./manuscript";

const note = (path: string, kind = "note"): TreeNote => ({ name: path.slice(path.lastIndexOf("/") + 1), path, size: 1, kind, mediaType: "text/markdown" });
const folder = (path: string, notes: TreeNote[], folders: TreeFolder[] = []): TreeFolder => ({ name: path.slice(path.lastIndexOf("/") + 1), path, notes, folders });

const book = folder(
  "/W/Book",
  [note("/W/Book/01 Opening.md"), note("/W/Book/02 End.md"), note("/W/Book/cover.png", "image")],
  [folder("/W/Book/Appendix", [note("/W/Book/Appendix/Sources.md")]), folder("/W/Book/Empty", [], [folder("/W/Book/Empty/Deeper", [])])],
);

describe("treeEntries", () => {
  it("lists the folder's notes as the tree shows them, folders first, subfolders as parts, attachments and empty folders left out", () => {
    expect(treeEntries(book)).toEqual([
      { kind: "part", title: "Appendix", path: "/W/Book/Appendix", depth: 0 },
      { kind: "chapter", title: "Sources", path: "/W/Book/Appendix/Sources.md", depth: 1 },
      { kind: "chapter", title: "01 Opening", path: "/W/Book/01 Opening.md", depth: 0 },
      { kind: "chapter", title: "02 End", path: "/W/Book/02 End.md", depth: 0 },
    ]);
  });

  it("notesBelow counts every note below the folder, no attachments", () => {
    expect(notesBelow(book).map((n) => n.path)).toEqual(["/W/Book/Appendix/Sources.md", "/W/Book/01 Opening.md", "/W/Book/02 End.md"]);
  });
});

describe("compileListOf", () => {
  it("reads a compile list, inline or one item a line, wiki links quoted or not", () => {
    expect(compileListOf('---\ntitle: My Book\ncompile: ["[[02 End]]", Opening]\n---\nText')).toEqual(["[[02 End]]", "Opening"]);
    expect(compileListOf("---\ncompile:\n  - \"[[02 End]]\"\n  - [[01 Opening|first]]\n---\n")).toEqual(["[[02 End]]", "[[01 Opening|first]]"]);
  });

  it("is null without one, or where compile is no list", () => {
    expect(compileListOf("# Just text")).toBeNull();
    expect(compileListOf("---\ntitle: x\n---\n")).toBeNull();
    expect(compileListOf("---\ncompile: yes\n---\n")).toBeNull();
  });
});

describe("compileNoteOf", () => {
  const contents = new Map([
    ["/W/Book/01 Opening.md", "# Opening"],
    ["/W/Book/02 End.md", '---\ntitle: "My Book"\ncompile: ["[[01 Opening]]"]\n---\n'],
    ["/W/Book/Appendix/Sources.md", "---\ncompile: [x]\n---\n"],
  ]);

  it("is the first note directly in the folder with a compile list, its title the manuscript's", () => {
    expect(compileNoteOf(book, contents)).toEqual({ path: "/W/Book/02 End.md", list: ["[[01 Opening]]"], title: "My Book" });
  });

  it("is null where only a note in a subfolder has one", () => {
    const without = new Map(contents);
    without.set("/W/Book/02 End.md", "text");
    expect(compileNoteOf(book, without)).toBeNull();
  });
});

describe("resolveCompile", () => {
  const twice = folder("/W/Book", [note("/W/Book/Sources.md"), ...book.notes], book.folders);

  it("finds each item in the folder, by relative path or by name (the shallowest), and names what it doesn't find", () => {
    expect(resolveCompile(["[[02 End]]", "Appendix/Sources", "Appendix/Sources.md", "[[01 Opening#Start|first]]", "Nope", "[[../Other]]"], book)).toEqual({
      chapters: [
        { kind: "chapter", title: "02 End", path: "/W/Book/02 End.md", depth: 0 },
        { kind: "chapter", title: "Sources", path: "/W/Book/Appendix/Sources.md", depth: 0 },
        { kind: "chapter", title: "Sources", path: "/W/Book/Appendix/Sources.md", depth: 0 },
        { kind: "chapter", title: "01 Opening", path: "/W/Book/01 Opening.md", depth: 0 },
      ],
      missing: ["Nope", "[[../Other]]"],
      left: 0,
    });
    expect(resolveCompile(["Sources"], twice).chapters[0].path).toBe("/W/Book/Sources.md");
  });

  it("never names an attachment or a folder as a chapter", () => {
    expect(resolveCompile(["cover.png", "Appendix"], book)).toEqual({ chapters: [], missing: ["cover.png", "Appendix"], left: 0 });
  });

  it("takes at most 200 chapters and 200 names it doesn't find, counting the items it left (L10-18)", () => {
    const many = resolveCompile(Array(1000).fill("[[02 End]]"), book);
    expect(many.chapters).toHaveLength(200);
    expect(many.missing).toHaveLength(0);
    expect(many.left).toBe(800);
    const unknown = resolveCompile(Array(1000).fill("Nope"), book);
    expect(unknown.missing).toHaveLength(200);
    expect(unknown.left).toBe(800);
  });
});

describe("opensWithTitle", () => {
  it("is true where the body's first block is a level-1 heading", () => {
    expect(opensWithTitle("\n\n# Opening\nText")).toBe(true);
    expect(opensWithTitle("Opening\n=======\n")).toBe(true);
    expect(opensWithTitle("## Part\n# Late")).toBe(false);
    expect(opensWithTitle("Text\n# Late")).toBe(false);
    expect(opensWithTitle("")).toBe(false);
  });
});

describe("remarkShiftHeadings", () => {
  const depths = (md: string, by: number) => {
    const processor = unified().use(remarkParse).use(remarkShiftHeadings, { by });
    const tree = processor.runSync(processor.parse(md)) as unknown as { children: { type: string; depth?: number }[] };
    return tree.children.filter((n) => n.type === "heading").map((n) => n.depth);
  };

  it("lowers every heading by the depth, never below level 6", () => {
    expect(depths("# A\n## B\n##### E\n###### F\nT\n=", 1)).toEqual([2, 3, 6, 6, 2]);
    expect(depths("# A\n## B", 0)).toEqual([1, 2]);
  });
});

it("escapeTitle keeps a name's Markdown characters text", () => {
  expect(escapeTitle("*Draft* [v2] #1 <b>")).toBe("\\*Draft\\* \\[v2\\] \\#1 \\<b>");
});
