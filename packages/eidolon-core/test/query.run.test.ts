// SPDX-License-Identifier: LGPL-3.0-or-later
// The cells and the cut that the conformance case a-run-as-the-app-receives-it.yaml can't write in its notation.
import { describe, expect, it } from "vitest";
import { Base } from "../src/query/base";
import { QueryNote } from "../src/query/note";
import { Properties } from "../src/query/properties";
import { PropertyTypes } from "../src/query/propertyTypes";
import { Query } from "../src/query/query";
import { toCell, toRun } from "../src/query/run";
import { numberValue, regexValue, noteRefValue } from "../src/query/value";

const note = (path: string, content = "") => new QueryNote(path, content, Properties.read(content, PropertyTypes.none));
const nowhere = () => false;
const NOW = "2026-01-01T12:00:00";

describe("toCell", () => {
  it("writes NaN and the infinities as JavaScript does, since JSON has no number for them", () => {
    expect(toCell(numberValue(Number.NaN), nowhere)).toEqual({ t: "number", v: "NaN" });
    expect(toCell(numberValue(-Infinity), nowhere)).toEqual({ t: "number", v: "-Infinity" });
  });

  it("writes a regex as JavaScript does", () => {
    expect(toCell(regexValue({ toString: () => "/a+/i" }, false, "/a+/i", null, 2), nowhere)).toEqual({ t: "regex", v: "/a+/i" });
  });

  it("writes this as its file", () => {
    expect(toCell(noteRefValue(note("People/Ann.md")), nowhere)).toEqual({ t: "file", path: "People/Ann.md" });
  });
});

describe("rows", () => {
  const notes = ["a.md", "b.md", "c.md", "d.md"].map((p) => note(p));
  const base = Base.parse("views:\n  - type: table\n    name: Two\n    limit: 2\n");

  it("replaces the view's limit in either direction, and leaves the total alone", () => {
    expect(base.run(null, notes, null, NOW).rows.length).toBe(2);
    expect(base.run(null, notes, null, NOW, 1).rows.length).toBe(1);
    const all = base.run(null, notes, null, NOW, 10);
    expect([all.rows.length, all.total, all.limit]).toEqual([4, 4, 2]);
  });

  it("refuses what isn't a whole number from zero", () => {
    expect(() => base.run(null, notes, null, NOW, -1)).toThrow(RangeError);
    expect(() => base.run(null, notes, null, NOW, 1.5)).toThrow(RangeError);
  });

  it("names the one table of a base without views", () => {
    const run = toRun(Base.parse("").run(null, notes, null, NOW), [], nowhere);
    expect([run.view, run.views, run.limit]).toEqual(["Table", ["Table"], null]);
  });
});

describe("block", () => {
  const content = "```base\nviews:\n  - type: table\n    name: A\n  - type: table\n    name: B\n```\ntext\n```base\nfilters: file.name == \"b\"\n```\n";
  const query = Query.read(note("Q.md", content));
  const notes = ["a.md", "b.md"].map((p) => note(p));

  it("runs one base block of the note with its own views only", () => {
    expect(query.viewNames).toEqual(["A", "B"]);
    expect(query.block(0).viewNames).toEqual(["A", "B"]);
    const second = query.block(1);
    expect(second.viewNames).toEqual([]);
    const result = second.run(null, new Map(), notes, NOW);
    expect([result.view, result.rows.map((r) => r.note.path)]).toEqual(["Table", ["b.md"]]);
  });

  it("is the call error unknown-view for a block the note hasn't", () => {
    for (const index of [2, -1, 0.5]) {
      expect(() => query.block(index)).toThrow(expect.objectContaining({ code: "unknown-view" }) as unknown as Error);
    }
  });
});

describe("sort", () => {
  const notes = [note("a.md", "---\nn: 2\n---\n"), note("b.md", "---\nn: 1\n---\n"), note("c.md"), note("d.md", "---\nn: 3\n---\n")];
  const base = Base.parse("views:\n  - type: table\n    name: T\n    limit: 2\n    order: [file.name, n]\n    sort:\n      - property: file.name\n        direction: DESC\n");
  const paths = (sort?: { column: string; direction: "ASC" | "DESC" }, rows?: number) => base.run(null, notes, null, NOW, rows, sort).rows.map((r) => r.note.path);

  it("replaces the view's sort for this run, before the cut, with empties last in either direction", () => {
    expect(paths()).toEqual(["d.md", "c.md"]);
    expect(paths({ column: "n", direction: "ASC" })).toEqual(["b.md", "a.md"]);
    expect(paths({ column: "n", direction: "DESC" }, 10)).toEqual(["d.md", "a.md", "b.md", "c.md"]);
    expect(paths({ column: "n", direction: "ASC" }, 10)).toEqual(["b.md", "a.md", "d.md", "c.md"]);
  });

  it("is the call error unknown-column for a column the view doesn't show", () => {
    expect(() => paths({ column: "file.path", direction: "ASC" })).toThrow(expect.objectContaining({ code: "unknown-column" }) as unknown as Error);
  });

  it("refuses a direction other than ASC or DESC", () => {
    expect(() => paths({ column: "n", direction: "desc" as "DESC" })).toThrow(RangeError);
  });
});

describe("sort with groupBy", () => {
  const notes = [note("a.md", "---\ns: x\nn: 2\n---\n"), note("b.md", "---\ns: y\nn: 1\n---\n"), note("c.md", "---\ns: x\nn: 1\n---\n")];
  const base = Base.parse("views:\n  - type: table\n    name: T\n    groupBy: { property: s }\n    order: [file.name, s, n]\n");
  const run = (sort?: { column: string; direction: "ASC" | "DESC" }) => {
    const r = base.run(null, notes, null, NOW, undefined, sort);
    return [r.groups!.map((g) => (g.value.kind === "text" ? g.value.text : "?")), r.rows.map((x) => x.note.path)];
  };

  it("by the grouped column orders the groups, and the rows keep the view's sort within them", () => {
    expect(run({ column: "s", direction: "DESC" })).toEqual([["y", "x"], ["b.md", "a.md", "c.md"]]);
  });

  it("by another column sorts the rows within the groups", () => {
    expect(run({ column: "n", direction: "ASC" })).toEqual([["x", "y"], ["c.md", "a.md", "b.md"]]);
  });
});
