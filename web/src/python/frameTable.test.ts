// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { plotOf } from "../note/blocks/chartData";
import { parseTable, serialiseTable } from "../note/blocks/tableModel";
import { frameTable, numberText, thinnedRows } from "./frameTable";
import type { Frame } from "./columns";

const frame: Frame = {
  columns: [
    { name: "time [s]", kind: "number", values: [0, 0.5, 1e-7] },
    { name: "T_hot [°C]", kind: "number", values: [600, 690.25, null] },
    { name: "day", kind: "date", values: ["2026-11-29T00:00:00", "2026-11-30T00:00:00", null] },
    { name: "note", kind: "text", values: ["ok *bold* [[x]]", "a|b", "http://x.example"] },
  ],
};

describe("a DataFrame as a Markdown table (ADR 0113)", () => {
  it("writes numbers without an exponent", () => {
    expect(numberText(1e-7)).toBe("0.0000001");
    expect(numberText(690.25)).toBe("690.25");
    expect(numberText(1e21)).toBe("1000000000000000000000");
  });

  it("gives numbers and dates at midnight their formats, and writes every cell inert", () => {
    const text = serialiseTable(frameTable(frame));
    expect(parseTable(text).columns.map((c) => c.format)).toEqual(["number", "number", "date", ""]);
    expect(text.split("\n").slice(-5)).toEqual([
      "| time \\[s\\] | T\\_hot \\[°C\\] | day | note |",
      "| ---: | ---: | --- | --- |",
      "| 0 | 600 | 2026-11-29 | ok \\*bold\\* \\[\\[x\\]\\] |",
      "| 0.5 | 690.25 | 2026-11-30 | a\\|b |",
      "| 0.0000001 |  |  | `http://x.example` |",
    ]);
  });

  it("writes the rows asked for, in their order, with the chart given", () => {
    const t = frameTable(frame, [1, 0], { type: "xy", title: "Run", x: "time [s]", series: [["T_hot [°C]", ""]], lines: [{ label: "target", value: 690 }] });
    expect(t.rows.slice(1).map((r) => r.cells[0])).toEqual(["0.5", "0"]);
    const plot = plotOf(t);
    expect(plot).toMatchObject({ type: "xy", x: { name: "time", unit: "s" }, series: [{ name: "T_hot", unit: "°C" }], lines: [{ label: "target", value: 690 }] });
    expect(plotOf(parseTable(serialiseTable(t)))).toMatchObject({ type: "xy", series: [{ name: "T_hot", unit: "°C" }] });
  });

  it("keeps dates with a time as text, which a chart still reads as time", () => {
    const f: Frame = { columns: [{ name: "t", kind: "date", values: ["2026-11-29T10:15:00"] }] };
    expect(frameTable(f).columns[0].format).toBe("");
    expect(frameTable(f).rows[1].cells[0]).toBe("2026-11-29T10:15:00");
  });
});

describe("rows thinned for keeping", () => {
  it("keeps every row where there are few, and at most the budget of a long run, its drop among them", () => {
    const n = 20_000;
    const f: Frame = { columns: [{ name: "t", kind: "number", values: Array.from({ length: n }, (_, i) => i) }, { name: "T", kind: "number", values: Array.from({ length: n }, (_, i) => (i < 12_000 ? 690 : 550)) }] };
    expect(thinnedRows(f, "t", ["T"], 50_000)).toBeNull();
    const rows = thinnedRows(f, "t", ["T"], 1000)!;
    expect(rows.length).toBeLessThanOrEqual(1000);
    expect(new Set(rows.map((r) => f.columns[1].values[r]))).toEqual(new Set([690, 550]));
    expect(rows.every((r, i) => i === 0 || r > rows[i - 1])).toBe(true);
  });
});
