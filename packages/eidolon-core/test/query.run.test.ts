// SPDX-License-Identifier: LGPL-3.0-or-later
// The cells and the cut that the conformance case a-run-as-the-app-receives-it.yaml can't write in its notation.
import { describe, expect, it } from "vitest";
import { Base } from "../src/query/base";
import { QueryNote } from "../src/query/note";
import { Properties } from "../src/query/properties";
import { PropertyTypes } from "../src/query/propertyTypes";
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
