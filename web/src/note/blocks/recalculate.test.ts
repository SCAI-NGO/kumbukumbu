// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { cellAt, recalculated, recalculation } from "./recalculate";

const NOW = "2026-12-06T12:00:00";

const note = [
  "# Money",
  "",
  "<!-- kumbu:table",
  "formulas:",
  '  Profit: "Revenue - Costs"',
  "-->",
  "| Month | Revenue | Costs | Profit |",
  "|---|--:|--:|--:|",
  "| Jan | 2500 | 300 | 1700 |",
  "| Feb | 1900 | 420 | 1480 |",
  "^money",
  "",
  "> <!-- kumbu:table",
  "> formulas:",
  ">   Total: \"tables.money.Profit.last() * 2\"",
  "> -->",
  "> | Total |",
  "> |---|",
  "> | 0 |",
  "",
  "After.",
].join("\n");

describe("recalculating a note's tables in Write mode", () => {
  it("writes every formula cell's computed value into the text, tables read by others included", () => {
    const out = recalculated(note, NOW).split("\n");
    expect(out[8]).toBe("| Jan | 2500 | 300 | 2200 |");
    expect(out[9]).toBe("| Feb | 1900 | 420 | 1480 |");
    expect(out[18]).toBe("> | 2960 |");
    expect(out.slice(-2)).toEqual(["", "After."]);
  });

  it("leaves a note whose values are current, or that has no formulas, as it is", () => {
    const current = recalculated(note, NOW);
    expect(recalculated(current, NOW)).toBe(current);
    const plain = "| a | b |\n|---|---|\n| 1 |  2 |";
    expect(recalculated(plain, NOW)).toBe(plain);
  });
});

describe("the edit a recalculation makes", () => {
  const single = note.slice(0, note.indexOf("^money"));

  it("replaces only what changed, and keeps the caret where it was in the text around it", () => {
    const at = single.indexOf("| Feb");
    const edit = recalculation(single, NOW, at, at)!;
    expect(single.slice(0, edit.start) + edit.text + single.slice(edit.end)).toBe(recalculated(single, NOW));
    expect(edit.end - edit.start).toBeLessThan(5);
    const shift = edit.text.length - (edit.end - edit.start);
    expect([edit.selStart, edit.selEnd]).toEqual([at + shift, at + shift]);
  });

  it("leaves a caret before the change in its place", () => {
    const edit = recalculation(single, NOW, 3, 5)!;
    expect([edit.selStart, edit.selEnd]).toEqual([3, 5]);
  });

  it("is null when nothing changes", () => {
    expect(recalculation(recalculated(note, NOW), NOW, 0, 0)).toBeNull();
  });
});

describe("the table cell at the caret", () => {
  it("names the table, the row and the cell, and changes from cell to cell", () => {
    const row = note.indexOf("| Jan");
    const jan = cellAt(note, row + 3);
    expect(jan).not.toBeNull();
    expect(cellAt(note, row + 4)).toBe(jan);
    expect(cellAt(note, row + 7)).not.toBe(jan);
    expect(cellAt(note, note.indexOf("| Feb") + 3)).not.toBe(jan);
  });

  it("is null outside a table", () => {
    expect(cellAt(note, 2)).toBeNull();
    expect(cellAt(note, note.length)).toBeNull();
  });

  it("counts an escaped pipe as part of its cell, as GFM does", () => {
    const text = "| a | b |\n|---|---|\n| x \\| y | z |";
    const row = text.lastIndexOf("\n") + 1;
    expect(cellAt(text, row + 2)).toBe(cellAt(text, row + 7));
    expect(cellAt(text, row + 7)).not.toBe(cellAt(text, row + 11));
  });
});
