// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeNote, rawOf, writeValues } from "./note/blocks/tableFormulas";
import { serialiseTable } from "./note/blocks/tableModel";

// The example vaults in examples/ ship with their tables' computed values written into the cells, as the table editor
// writes them. A change to the formula language must not leave them showing values their own formulas no longer give.
// Vitest runs in web/.
const root = join(process.cwd(), "../examples");
const notes = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((p) => p.endsWith(".md"));

describe("the example vaults", () => {
  it("are there", () => expect(notes.length).toBeGreaterThan(0));

  it.each(notes)("%s: every table holds the values its formulas compute", (path) => {
    const source = readFileSync(join(root, path), "utf8");
    const { tables, results } = computeNote(source, "2026-11-30T12:00:00");
    if (!results) return;
    tables.forEach((t, i) => {
      const errors = [...results[i].cells.flat(), ...results[i].summary].filter((v) => v?.kind === "error");
      expect(errors.map((v) => v && rawOf(v))).toEqual([]);
      expect(serialiseTable(writeValues(t.table, results[i]))).toBe(serialiseTable(t.table));
    });
  });
});
