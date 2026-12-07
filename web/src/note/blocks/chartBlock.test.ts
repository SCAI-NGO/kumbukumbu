// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { chartBlock, chartComment, embeddedChart, embedTarget, newBlockId, ownChart } from "./chartBlock";
import { plotOf } from "./chartData";
import { parseTable } from "./tableModel";

const note = [
  "# Sales",
  "",
  "<!-- kumbu:table",
  "formulas:",
  "  Total: \"Sales + Cost\"",
  "chart:",
  "  type: line",
  "  x: Month",
  "  series:",
  "    Sales: \"#257de0\"",
  "-->",
  "| Month | Sales | Cost | Total |",
  "| --- | --- | --- | --- |",
  "| Jan | 10 | 4 | |",
  "| Feb | 12 | 5 | |",
  "",
  "^q3",
  "",
].join("\n");

describe("chartComment", () => {
  it("reads a one-line comment as no settings of its own", () => {
    expect(chartComment("<!-- kumbu:chart -->")).toEqual([]);
    expect(chartComment("<!--kumbu:chart-->")).toEqual([]);
  });

  it("reads the lines between the open and the close", () => {
    expect(chartComment("<!-- kumbu:chart\ntype: pie\nx: Month\n-->")).toEqual(["type: pie", "x: Month"]);
    expect(chartComment("<!-- kumbu:chart\r\ntype: pie\r\n-->")).toEqual(["type: pie"]);
  });

  it("leaves every other comment alone", () => {
    expect(chartComment("<!-- kumbu:table\nformats:\n-->")).toBeNull();
    expect(chartComment("<!-- a note to myself -->")).toBeNull();
    expect(chartComment("<!-- kumbu:chart\ntype: pie")).toBeNull();
    expect(chartComment("<div>kumbu:chart</div>")).toBeNull();
  });
});

describe("ownChart", () => {
  it("is none for no settings, blank lines or comments only", () => {
    expect(ownChart([])).toBeNull();
    expect(ownChart(["", "  # later"])).toBeNull();
  });

  it("reads the keys of a table's chart section, at the top level", () => {
    expect(ownChart(["type: pie", "x: Month", "series:", "  Cost: \"#f47230\"", "rotation: 90"])).toEqual({
      type: "pie",
      title: "",
      x: "Month",
      series: [["Cost", "#f47230"]],
      rotation: 90,
    });
  });
});

describe("embeddedChart", () => {
  it("draws the table's own chart, its formulas computed", () => {
    const found = embeddedChart(note, "q3", null);
    if (found.kind !== "chart") throw new Error(found.kind);
    expect(found.table.chart?.type).toBe("line");
    expect(found.table.rows.slice(1).map((r) => r.cells[3])).toEqual(["14", "17"]);
    const plot = plotOf(found.table);
    expect(plot.type === "line" && plot.series.map((s) => s.name)).toEqual(["Sales"]);
  });

  it("finds the table by its id, ignoring case", () => {
    expect(embeddedChart(note, "Q3", null).kind).toBe("chart");
  });

  it("draws a view of its own over the same table", () => {
    const found = embeddedChart(note, "q3", ownChart(["type: bar", "x: Month", "series:", "  Total: \"\"", "  Cost: \"\""]));
    if (found.kind !== "chart") throw new Error(found.kind);
    expect(found.table.chart?.type).toBe("bar");
    const plot = plotOf(found.table);
    expect(plot.type === "bar" && plot.series.map((s) => [s.name, s.values])).toEqual([
      ["Cost", [4, 5]],
      ["Total", [14, 17]],
    ]);
  });

  it("says so where no table has the id", () => {
    expect(embeddedChart(note, "nope", null)).toEqual({ kind: "noTable" });
    expect(embeddedChart("A paragraph. ^p\n", "p", null)).toEqual({ kind: "noTable" });
  });
});

describe("chartBlock", () => {
  it("copies the chart as shown, with the embed of its table", () => {
    const table = parseTable(["<!-- kumbu:table", "chart:", "  type: bar", "  title: Per month", "  x: Month", "  series:", "    Sales: \"#257de0\"", "-->", "| Month | Sales |", "| --- | --- |", "| Jan | 1 |"].join("\n"));
    expect(chartBlock("Reports/Sales", "q3", table)).toBe(
      ["<!-- kumbu:chart", "type: bar", "title: Per month", "x: Month", "series:", "  Sales: \"#257de0\"", "-->", "![[Reports/Sales#^q3]]"].join("\n"),
    );
  });

  it("copies the first guess of a table without a chart", () => {
    const table = parseTable(["| Month | Sales |", "| --- | --- |", "| Jan | 1 |"].join("\n"));
    expect(chartBlock("Sales", "q3", table)).toBe(["<!-- kumbu:chart", "type: bar", "x: Month", "series:", "  Sales: \"#257de0\"", "-->", "![[Sales#^q3]]"].join("\n"));
  });
});

describe("embedTarget", () => {
  it("is the note's path in its vault, without .md", () => {
    expect(embedTarget("/Work/Reports/Sales.md")).toBe("Reports/Sales");
    expect(embedTarget("/Work/Sales.md")).toBe("Sales");
  });
});

describe("newBlockId", () => {
  it("is six letters and digits no block of the note has", () => {
    const ids = ["aaaaaa", "bbbbbb"];
    let n = 0;
    const id = newBlockId("x ^aaaaaa\n", () => ids[n++]);
    expect(id).toBe("bbbbbb");
    expect(newBlockId("")).toMatch(/^[a-z0-9]{6}$/);
  });
});
