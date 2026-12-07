// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { csvRows } from "./csvFormulas";
import { describe, expect, it } from "vitest";
import { blockAt, blocksAt, blockText, withPrefix } from "./blockAt";
import {
  addColumnsForExtras,
  deleteColumn,
  deleteRow,
  extraCells,
  insertColumn,
  insertRow,
  isEmpty,
  moveColumn,
  moveRow,
  newTable,
  parseTable,
  serialiseTable,
  setAlign,
  setCell,
  setChart,
  setColumnAxis,
  setColumnChart,
  setFormat,
  setFormula,
  setSummary,
  tableFromRows,
  tableInsertion,
} from "./tableModel";

const roundTrips = [
  "| a | b |\n|---|---|\n| 1 | 2 |",
  "| Name   | Age |\n| :----- | --: |\n| Alice  |  30 |\n| Bob    |   4 |",
  "|a|b|\n|-|-|\n|1|2|",
  "a | b\n--- | ---\n1 | 2",
  "| a | b\n| --- | ---\n| 1 | 2",
  "a | b |\n--- | --- |\n1 | 2 |",
  "| a | b |\n|:-:|---|\n| `x \\| y` | \\| |",
  "| a | b | c |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 | 4 | 5 |",
  "| a | b |\r\n|---|---|\r\n| 1 | 2 |",
  "| a |\n|---|",
  "  | a | b |\n  |---|---|\n  | 1 | 2 |  ",
  "| a | b |\n|---|---|\nloose",
];

const plainCsv = { decimalComma: false, summary: false, formulas: false };

describe("reading a table", () => {
  it.each(roundTrips)("gives %j back byte for byte, unchanged", (text) => {
    expect(serialiseTable(parseTable(text))).toBe(text);
  });

  it("reads the header, the rows and their cells trimmed, \\| as |", () => {
    const t = parseTable("| Name | Note |\n|---|---|\n|  Ann  | `a \\| b` |\n| **B** | [[Link]] |");
    expect(t.rows.map((r) => r.cells)).toEqual([
      ["Name", "Note"],
      ["Ann", "`a | b`"],
      ["**B**", "[[Link]]"],
    ]);
  });

  it("keeps an escaped backslash before a pipe as the cell's end", () => {
    expect(parseTable("| a | b |\n|---|---|\n| x\\\\| y |").rows[1].cells).toEqual(["x\\\\", "y"]);
  });

  it("reads the alignment of every column from the delimiter row", () => {
    expect(parseTable("| a | b | c | d |\n|---|:--|:-:|--:|").columns.map((c) => c.align)).toEqual(["none", "left", "centre", "right"]);
  });

  it("shows a ragged row with empty cells and keeps the cells beyond the header apart", () => {
    const t = parseTable("| a | b | c |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 | 4 | 5 |\n| 1 | 2 | 3 | 4 |");
    expect(t.rows[1].cells).toEqual(["1", "", ""]);
    expect(t.rows[2].cells).toEqual(["1", "2", "3"]);
    expect(t.rows[2].extra).toEqual(["4", "5"]);
    expect(extraCells(t)).toEqual({ cells: 3, columns: 2 });
  });

  it("reads a table without body rows", () => {
    const t = parseTable("| a | b |\n|---|---|");
    expect(t.rows).toHaveLength(1);
    expect(t.columns).toHaveLength(2);
  });
});

// Every table of the notes the block finder's shared cases hold, and of the frame's own cases, as the editor gets it.
const notes: string[] = [
  ...(JSON.parse(readFileSync(join(import.meta.dirname, "..", "blocks.cases.json"), "utf8")) as { note: string }[]).map((c) => c.note),
  "Before\n\n> | a | b |\n> |---|---|\n> | 1 | 2 |\n\nAfter",
  "> [!note]\n> | a | b |\n> | :-- | --: |\n> | 1 | 2 |",
  "- item\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |\n  ^id",
  "| a | b |\r\n|---|---|\r\n| 1 | 2 |\r\n\r\ntext",
];
const tables = notes.flatMap((note) => {
  const found = new Map<number, ReturnType<typeof blockAt> & object>();
  for (let i = 0; i <= note.length; i++) for (const b of blocksAt(note, i)) if (b.kind === "table") found.set(b.start, b);
  return [...found.values()].map((block) => ({ note, block }));
});

describe("every table the block finder finds", () => {
  it("is some", () => expect(tables.length).toBeGreaterThan(5));

  it.each(tables.map((t, i) => [i, t] as const))("#%i opened and closed leaves the note as it was", (_, { note, block }) => {
    const written = withPrefix(serialiseTable(parseTable(blockText(note, block))), block.prefix);
    expect(note.slice(0, block.start) + written + note.slice(block.end)).toBe(note);
  });

  it.each(tables.map((t, i) => [i, t] as const))("#%i with its header's first cell changed changes that line only", (_, { note, block }) => {
    const text = blockText(note, block);
    const written = serialiseTable(setCell(parseTable(text), 0, 0, "changed")).split("\n");
    const lines = text.split("\n");
    expect(written).toHaveLength(lines.length);
    expect(written.filter((line, i) => line !== lines[i])).toHaveLength(1);
    expect(written[0].replace(/\r$/, "")).toMatch(/changed/);
  });
});

describe("writing it back", () => {
  it("rewrites only the line of a changed cell, in the header's style, one space inside each pipe and no padding", () => {
    const text = "| Name   | Age |\n| :----- | --: |\n| Alice  |  30 |\n| Bob    |   4 |";
    expect(serialiseTable(setCell(parseTable(text), 2, 1, "5"))).toBe("| Name   | Age |\n| :----- | --: |\n| Alice  |  30 |\n| Bob | 5 |");
  });

  it.each([
    ["a | b\n--- | ---\n1 | 2", "a | b\n--- | ---\n1 | 3"],
    ["| a | b\n| --- | ---\n| 1 | 2", "| a | b\n| --- | ---\n| 1 | 3"],
    ["a | b |\n--- | --- |\n1 | 2 |", "a | b |\n--- | --- |\n1 | 3 |"],
    ["|a|b|\n|-|-|\n|1|2|", "|a|b|\n|-|-|\n| 1 | 3 |"],
  ])("takes the leading and trailing pipes of the header: %j", (text, written) => {
    expect(serialiseTable(setCell(parseTable(text), 1, 1, "3"))).toBe(written);
  });

  it("without outer pipes, gives an empty first or last cell the pipe that keeps it", () => {
    const t = setCell(setCell(parseTable("a | b\n--- | ---\n1 | 2"), 1, 0, ""), 1, 1, "");
    expect(serialiseTable(t)).toBe("a | b\n--- | ---\n|  |  |");
    expect(parseTable(serialiseTable(t)).rows[1].cells).toEqual(["", ""]);
  });

  it("writes the header row new when a header cell changes", () => {
    expect(serialiseTable(setCell(parseTable("| a  | b |\n|----|---|\n| 1  | 2 |"), 0, 0, "Name"))).toBe("| Name | b |\n|----|---|\n| 1  | 2 |");
  });

  it("writes | as \\| (inside code too), and leaves one already escaped", () => {
    const t = setCell(setCell(parseTable("| a | b |\n|---|---|\n| 1 | 2 |"), 1, 0, "`x|y`"), 1, 1, "p\\|q \\\\|r");
    expect(serialiseTable(t)).toBe("| a | b |\n|---|---|\n| `x\\|y` | p\\|q \\\\\\|r |");
  });

  it("writes a line break in a cell as a space, and keeps a <br>", () => {
    const t = setCell(parseTable("| a |\n|---|\n| 1 |"), 1, 0, "one\ntwo\r\nthree<br>four");
    expect(serialiseTable(t)).toBe("| a |\n|---|\n| one two three<br>four |");
  });

  it("trims a cell, and a change that only adds space around it is none", () => {
    const text = "| a |\n|---|\n| 1 |";
    expect(serialiseTable(setCell(parseTable(text), 1, 0, "  1 "))).toBe(text);
    expect(serialiseTable(setCell(parseTable(text), 1, 0, " 2 "))).toBe("| a |\n|---|\n| 2 |");
  });

  it("gives the text back when a change is undone by another", () => {
    const text = "| a | b |\n|---|---|\n| 1 | 2 |";
    let t = setCell(parseTable(text), 1, 0, "x");
    t = setCell(t, 1, 0, "1");
    expect(serialiseTable(t)).toBe(text);
    expect(serialiseTable(deleteColumn(insertColumn(parseTable(text), 1), 1))).toBe(text);
    expect(serialiseTable(moveColumn(moveColumn(parseTable(text), 0, 1), 1, 0))).toBe(text);
    expect(serialiseTable(setAlign(setAlign(parseTable(text), 0, "right"), 0, "none"))).toBe(text);
  });

  it("keeps the lines of a CRLF table and writes new ones with CRLF", () => {
    const text = "| a | b |\r\n|---|---|\r\n| 1 | 2 |\r\n| 3 | 4 |";
    expect(serialiseTable(setCell(parseTable(text), 1, 0, "x"))).toBe("| a | b |\r\n|---|---|\r\n| x | 2 |\r\n| 3 | 4 |");
    expect(serialiseTable(insertRow(parseTable(text), 3))).toBe("| a | b |\r\n|---|---|\r\n| 1 | 2 |\r\n| 3 | 4 |\r\n|  |  |");
    expect(serialiseTable(moveRow(parseTable(text), 2, 1))).toBe("| a | b |\r\n|---|---|\r\n| 3 | 4 |\r\n| 1 | 2 |");
  });

  it("keeps the cells beyond the header on a row nobody changed, and drops them from a rewritten one", () => {
    const text = "| a | b |\n|---|---|\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |";
    expect(serialiseTable(setCell(parseTable(text), 2, 0, "x"))).toBe("| a | b |\n|---|---|\n| 1 | 2 | 3 |\n| x | 5 |");
  });

  it("turns the cells beyond the header into columns, every row and the delimiter row new", () => {
    const t = addColumnsForExtras(parseTable("| a | b |\n|:-:|---|\n| 1 | 2 | 3 | 4 |\n| 5 |"));
    expect(extraCells(t)).toEqual({ cells: 0, columns: 0 });
    expect(serialiseTable(t)).toBe("| a | b |  |  |\n| :---: | --- | --- | --- |\n| 1 | 2 | 3 | 4 |\n| 5 |  |  |  |");
  });

  it("writes a ragged row it rewrites with all its cells", () => {
    expect(serialiseTable(setCell(parseTable("| a | b |\n|---|---|\n| 1 |"), 1, 0, "x"))).toBe("| a | b |\n|---|---|\n| x |  |");
  });
});

describe("rows and columns", () => {
  const text = "| a | b |\n|:--|--:|\n| 1 | 2 |\n| 3 | 4 |";

  it("a column inserted rewrites every row and the delimiter row", () => {
    expect(serialiseTable(insertColumn(parseTable(text), 1))).toBe("| a |  | b |\n| :--- | --- | ---: |\n| 1 |  | 2 |\n| 3 |  | 4 |");
    expect(serialiseTable(insertColumn(parseTable(text), 0))).toBe("|  | a | b |\n| --- | :--- | ---: |\n|  | 1 | 2 |\n|  | 3 | 4 |");
  });

  it("a column deleted, moved or realigned rewrites every row and the delimiter row", () => {
    expect(serialiseTable(deleteColumn(parseTable(text), 0))).toBe("| b |\n| ---: |\n| 2 |\n| 4 |");
    expect(serialiseTable(moveColumn(parseTable(text), 0, 1))).toBe("| b | a |\n| ---: | :--- |\n| 2 | 1 |\n| 4 | 3 |");
    expect(serialiseTable(setAlign(parseTable(text), 0, "centre"))).toBe("| a | b |\n| :---: | ---: |\n| 1 | 2 |\n| 3 | 4 |");
  });

  it("keeps the last column", () => {
    const one = parseTable("| a |\n|---|\n| 1 |");
    expect(deleteColumn(one, 0)).toBe(one);
  });

  it("rows inserted, deleted and moved leave the other lines as they are", () => {
    const padded = "| a  | b  |\n|----|----|\n| 1  | 2  |\n| 3  | 4  |";
    expect(serialiseTable(insertRow(parseTable(padded), 2))).toBe("| a  | b  |\n|----|----|\n| 1  | 2  |\n|  |  |\n| 3  | 4  |");
    expect(serialiseTable(deleteRow(parseTable(padded), 1))).toBe("| a  | b  |\n|----|----|\n| 3  | 4  |");
    expect(serialiseTable(moveRow(parseTable(padded), 2, 1))).toBe("| a  | b  |\n|----|----|\n| 3  | 4  |\n| 1  | 2  |");
  });

  it("keeps the header first: it can't be deleted or moved, nor a row moved above it", () => {
    const t = parseTable(text);
    expect(deleteRow(t, 0)).toBe(t);
    expect(moveRow(t, 0, 2)).toBe(t);
    expect(moveRow(t, 2, 0)).toBe(t);
  });
});

describe("a new table", () => {
  it("is a header of three empty columns and two empty rows, written with outer pipes and no alignment", () => {
    const t = newTable();
    expect(isEmpty(t)).toBe(true);
    expect(serialiseTable(setCell(t, 0, 0, "Name"))).toBe("| Name |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |");
    expect(isEmpty(setCell(t, 2, 2, "x"))).toBe(false);
  });

  it("is found by blockAt as the table it is", () => {
    const written = serialiseTable(setCell(newTable(), 1, 1, "x"));
    const block = blockAt(written, 0)!;
    expect(block.kind).toBe("table");
    expect(blockText(written, block)).toBe(written);
  });
});

describe("where a new table goes", () => {
  it.each([
    // [source with | as the caret, the source with the table as T]
    ["Some text|", "Some text\n\nT"],
    ["Some| text\nMore", "Some text\n\nT\n\nMore"],
    ["Some text|\n\nMore", "Some text\n\nT\n\nMore"],
    ["Some text\n|\nMore", "Some text\n\nT\n\nMore"],
    ["Some text\n\n|\n\nMore", "Some text\n\nT\n\nMore"],
    ["|", "T"],
    ["|\nMore", "T\n\nMore"],
    ["Text\n|", "Text\n\nT"],
    ["Text\n  |\nMore", "Text\n\nT\n\nMore"],
  ])("%j becomes %j", (marked, expected) => {
    const caret = marked.indexOf("|");
    const source = marked.replace("|", "");
    const { target, before, after } = tableInsertion(source, caret);
    expect(target.prefix).toBe("");
    expect(source.slice(0, target.start) + before + "T" + after + source.slice(target.end)).toBe(expected);
  });
});

describe("a table from rows and back", () => {
  it("takes the rows as the header and body, widened to the longest, in the old table's pipe style and line end", () => {
    const old = parseTable("a | b\r\n--|--\r\n1 | 2");
    const t = tableFromRows([["Name", "Price"], ["Tea", "3|50", "extra"], ["Coffee"]], old);
    expect(serialiseTable(t)).toBe("Name | Price |  |\r\n--- | --- | ---\r\nTea | 3\\|50 | extra\r\nCoffee |  |  |");
  });

  it("gives the cells as the grid shows them", () => {
    expect(csvRows(parseTable("| a | b \\| c |\n|---|---|\n| 1 |"), null, plainCsv).rows).toEqual([["a", "b | c"], ["1", ""]]);
  });
});

describe("a table's formats (spec §4.7)", () => {
  const withSettings = "<!-- kumbu:table\r\nformats:\r\n  Price:   currency:EUR\r\nsummaries:\r\n  Price: Sum\r\n-->\r\n| Item | Price |\r\n|---|--:|\r\n| Tea | 3.5 |";

  it("reads a column's format by its name, and keeps the comment byte for byte while no format changes", () => {
    const t = parseTable(withSettings);
    expect(t.columns.map((c) => c.format)).toEqual(["", "currency:EUR"]);
    expect(serialiseTable(setCell(t, 1, 0, "Coffee"))).toBe(withSettings.replace("| Tea |", "| Coffee |"));
    expect(serialiseTable(moveColumn(t, 1, 0)).split("\r\n").slice(0, 6)).toEqual(withSettings.split("\r\n").slice(0, 6));
  });

  it("writes the comment new when a format changes, keeping the other sections, and aligns a number right", () => {
    const t = setFormat(parseTable(withSettings), 0, "number:2");
    expect(serialiseTable(t)).toBe(
      "<!-- kumbu:table\r\nformats:\r\n  Item: number:2\r\n  Price: currency:EUR\r\nsummaries:\r\n  Price: Sum\r\n-->\r\n| Item | Price |\r\n| ---: | ---: |\r\n| Tea | 3.5 |",
    );
  });

  it("keeps a format and a summary with its column when the column is renamed, and drops them with the column", () => {
    const t = parseTable(withSettings);
    expect(serialiseTable(setCell(t, 0, 1, "Cost"))).toContain("formats:\r\n  Cost: currency:EUR\r\n");
    // The summary was the column's too: nothing is left for the comment.
    expect(serialiseTable(deleteColumn(t, 1))).toBe("| Item |\r\n| --- |\r\n| Tea |");
  });

  it("gives a table without settings its comment, and takes it away once every format is text again", () => {
    const plain = "| a | b |\n|---|---|\n| 1 | 2 |";
    const dated = setFormat(parseTable(plain), 1, "date");
    expect(serialiseTable(dated)).toBe("<!-- kumbu:table\nformats:\n  b: date\n-->\n" + plain);
    expect(serialiseTable(setFormat(parseTable(serialiseTable(dated)), 1, ""))).toBe(plain);
  });

  it("takes an ordinary comment as no settings, and as no line of the table", () => {
    expect(parseTable("| a |\n|---|").settings).toBeNull();
  });

  it("writes a decimal comma for CSV in every column, with or without a format, the header as it is", () => {
    const t = parseTable("<!-- kumbu:table\nformats:\n  n.b: number\n-->\n| n.b | t |\n|---|---|\n| 1.5 | 1.5 |");
    expect(csvRows(t, null, { ...plainCsv, decimalComma: true }).rows).toEqual([["n.b", "t"], ["1,5", "1,5"]]);
  });
});

describe("a table's chart (chart preview spec §3)", () => {
  const charted = '<!-- kumbu:table\nformats:\n  Sales: number\nchart:\n  type:  line\n  x: Month\n  series:\n    Sales: "#257de0"\n-->\n| Month | Sales | Cost |\n|---|---|---|\n| Jan | 3 | 1 |';

  it("reads the chart onto its columns, and keeps its lines byte for byte while it is unchanged", () => {
    const t = parseTable(charted);
    expect(t.chart).toEqual({ type: "line", title: "" });
    expect(t.columns.map((c) => c.chart ?? "")).toEqual(["x", "#257de0", ""]);
    expect(serialiseTable(setCell(t, 1, 1, "4"))).toBe(charted.replace("| 3 |", "| 4 |"));
  });

  it("writes the chart new when a series is added, and follows a renamed or moved column", () => {
    let t = setColumnChart(parseTable(charted), 2, "#f47230");
    t = setCell(t, 0, 0, "Period");
    t = moveColumn(t, 2, 1);
    expect(serialiseTable(t)).toContain('chart:\n  type: line\n  x: Period\n  series:\n    Cost: "#f47230"\n    Sales: "#257de0"\n-->');
  });

  it("has one x column: choosing another moves it", () => {
    const t = setColumnChart(parseTable(charted), 2, "x");
    expect(t.columns.map((c) => c.chart ?? "")).toEqual(["", "#257de0", "x"]);
  });

  it("drops a deleted column's series, and the whole section with the chart, keeping the formats", () => {
    const t = parseTable(charted);
    expect(serialiseTable(deleteColumn(t, 1))).toContain("chart:\n  type: line\n  x: Month\n-->");
    expect(serialiseTable(setChart(t, null))).toBe("<!-- kumbu:table\nformats:\n  Sales: number\n-->\n| Month | Sales | Cost |\n|---|---|---|\n| Jan | 3 | 1 |");
  });

  it("gives a table without settings a comment for a new chart", () => {
    const plain = "| a | b |\n|---|---|\n| x | 2 |";
    const t = setColumnChart(setColumnChart(setChart(parseTable(plain), { type: "bar", title: "Totals" }), 0, "x"), 1, "#257de0");
    expect(serialiseTable(t)).toBe('<!-- kumbu:table\nchart:\n  type: bar\n  title: Totals\n  x: a\n  series:\n    b: "#257de0"\n-->\n' + plain);
  });
});

describe("a chart's right value axis (chart preview spec §3a)", () => {
  const twoAxes = '<!-- kumbu:table\nchart:\n  type: line\n  x: Month\n  series:\n    Sales: ""\n    Temp: ""\n  axis:\n    Temp: right\n  y2:\n    max: 40\n-->\n| Month | Sales | Temp |\n|---|---|---|\n| Jan | 3 | 1 |';

  it("is read onto its series' column and written back as it opened", () => {
    const t = parseTable(twoAxes);
    expect(t.columns.map((c) => c.axis)).toEqual([undefined, undefined, "right"]);
    expect(t.chart).toEqual({ type: "line", title: "", y2: { max: 40 } });
    expect(serialiseTable(setCell(t, 0, 0, "Month"))).toBe(twoAxes);
  });

  it("goes with its column's name and leaves with its series", () => {
    const t = parseTable(twoAxes);
    expect(serialiseTable(setCell(t, 0, 2, "Temperature"))).toContain('    Temperature: ""\n  axis:\n    Temperature: right\n');
    expect(serialiseTable(setColumnChart(t, 2, "#123456"))).toContain("  axis:\n    Temp: right\n");
    expect(serialiseTable(setColumnChart(t, 2, undefined))).not.toContain("axis:");
    expect(setColumnChart(t, 2, "x").columns[2].axis).toBeUndefined();
    expect(setChart(t, null).columns[2].axis).toBeUndefined();
  });

  it("is chosen per series, and not for a column outside the chart", () => {
    const t = parseTable(twoAxes);
    expect(serialiseTable(setColumnAxis(t, 2, false))).not.toContain("axis:");
    expect(setColumnAxis(t, 1, true).columns[1].axis).toBe("right");
    expect(setColumnAxis(t, 0, true).columns[0].axis).toBeUndefined();
  });
});

describe("a table's formulas and summaries (table formulas spec §2)", () => {
  const sheet = '<!-- kumbu:table\nformulas:\n  Balance: "(prev.Balance || 0) + Hours"\nsummaries:\n  Hours: Sum\n-->\n| Day | Hours | Balance |\n|---|---|---|\n| 1 | 8 | 8 |';

  it("reads them onto their columns and keeps the comment while they are as they opened", () => {
    const t = parseTable(sheet);
    expect(t.columns.map((c) => [c.formula, c.summary])).toEqual([[undefined, undefined], [undefined, "Sum"], ["(prev.Balance || 0) + Hours", undefined]]);
    expect(serialiseTable(setCell(t, 1, 0, "2"))).toBe(sheet.replace("| 1 | 8 | 8 |", "| 2 | 8 | 8 |"));
  });

  it("writes a formula and a summary set, and takes them away", () => {
    const t = setSummary(setFormula(parseTable(sheet), 2, "Hours * 2"), 2, "values.last()");
    expect(serialiseTable(t)).toBe('<!-- kumbu:table\nformulas:\n  Balance: "Hours * 2"\nsummaries:\n  Hours: Sum\n  Balance: "values.last()"\n-->\n| Day | Hours | Balance |\n| --- | --- | --- |\n| 1 | 8 | 8 |'.replace("| --- | --- | --- |", "|---|---|---|"));
    expect(serialiseTable(setSummary(setFormula(parseTable(sheet), 2, null), 1, null))).toBe("| Day | Hours | Balance |\n|---|---|---|\n| 1 | 8 | 8 |");
  });
});

describe("a table's text, read and written in linear time", () => {
  const quick = (run: () => unknown) => {
    const started = performance.now();
    run();
    expect(performance.now() - started).toBeLessThan(200);
  };

  it("a long run of spaces or tabs in a cell", () => {
    const run = " \t".repeat(50_000);
    quick(() => expect(parseTable(`| name | n |\n| --- | --- |\n| a${run}b | 1 |`).rows[1].cells[0]).toBe(`a${run}b`));
  });

  it("a cell of many backslashes", () => {
    const table = parseTable("| A | B |\n|---|---|\n| 1 | 2 |");
    quick(() => expect(serialiseTable(setCell(table, 1, 0, `${"\\".repeat(100_000)}x`))).toContain("x | 2 |"));
  });

  it("still escapes a pipe no backslash escapes", () => {
    const table = parseTable("| A |\n|---|\n| 1 |");
    expect(serialiseTable(setCell(table, 1, 0, "a|b \\|c \\\\|d"))).toBe("| A |\n|---|\n| a\\|b \\|c \\\\\\|d |");
  });
});
