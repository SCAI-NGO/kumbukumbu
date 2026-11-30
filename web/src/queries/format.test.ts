// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Cell, QueryRun } from "./contract";
import { cellText, countText, durationWords, toCsv, toMarkdown } from "./format";

const run = (over: Partial<QueryRun> = {}): QueryRun => ({
  view: "Table",
  views: ["Table"],
  columns: ["file.name", "status", "due"],
  total: 2,
  rows: [
    { path: "/Work/Projects/Garden shed.md", isNote: true, group: null, editable: null, cells: [{ t: "link", path: "/Work/Projects/Garden shed.md", display: null, resolved: true }, { t: "text", v: "active" }, { t: "date", v: "2026-12-14", time: false }] },
    { path: "/Work/Tax, 2026.md", isNote: true, group: null, editable: null, cells: [{ t: "link", path: "/Work/Tax, 2026.md", display: "Tax | 2026", resolved: true }, { t: "text", v: 'say "hi"' }, { t: "null" }] },
  ],
  groups: null,
  summaries: [],
  warnings: [],
  meaning: null,
  asOf: null,
  limit: null,
  ...over,
});

describe("cellText", () => {
  const en = (c: Cell) => cellText(c, "en-GB");
  it("writes every kind as plain text", () => {
    expect(en({ t: "null" })).toBe("");
    expect(en({ t: "text", v: "<b>*hi*</b>" })).toBe("<b>*hi*</b>");
    expect(en({ t: "checkbox", v: true })).toBe("✓");
    expect(en({ t: "checkbox", v: false })).toBe("–");
    expect(en({ t: "number", v: 1234.5 })).toBe("1,234.5");
    expect(en({ t: "number", v: "NaN" })).toBe("NaN");
    expect(en({ t: "number", v: "Infinity" })).toBe("∞");
    expect(en({ t: "number", v: "-Infinity" })).toBe("−∞");
    expect(en({ t: "date", v: "2026-12-14", time: false })).toBe("14 Dec 2026");
    expect(en({ t: "date", v: "2026-12-14T09:05:00", time: true })).toBe("14 Dec 2026, 09:05");
    expect(en({ t: "duration", months: 0, days: 3, ms: 4 * 3_600_000 })).toBe("3 days 4 hours");
    expect(en({ t: "list", v: [{ t: "text", v: "a" }, { t: "number", v: 2 }] })).toBe("a, 2");
    expect(en({ t: "object", v: [["a", { t: "number", v: 1 }]] })).toBe("{a: 1}");
    expect(en({ t: "link", path: "/Work/Plan.md", display: null, resolved: true })).toBe("Plan");
    expect(en({ t: "link", path: "/Work/Plan.md", display: "The plan", resolved: true })).toBe("The plan");
    expect(en({ t: "file", path: "/Work/shot.png" })).toBe("shot.png");
    expect(en({ t: "regex", v: "/a+/i" })).toBe("/a+/i");
    expect(en({ t: "error", message: "Bad" })).toBe("Error: Bad");
  });
});

describe("durationWords", () => {
  it("names the two largest units", () => {
    expect(durationWords({ months: 0, days: 0, ms: 0 })).toBe("0 seconds");
    expect(durationWords({ months: 0, days: 0, ms: 1000 })).toBe("1 second");
    expect(durationWords({ months: 0, days: 0, ms: 90_000 })).toBe("1 minute 30 seconds");
    expect(durationWords({ months: 0, days: 0, ms: -3_600_000 })).toBe("−1 hour");
    expect(durationWords({ months: 0, days: 0, ms: 400 })).toBe("400 milliseconds");
    expect(durationWords({ months: 2, days: 3, ms: 5000 })).toBe("2 months 3 days");
    expect(durationWords({ months: 1, days: 0, ms: 5000 })).toBe("1 month");
    expect(durationWords({ months: 0, days: 1, ms: 0 })).toBe("1 day");
  });
});

describe("countText", () => {
  it("says rows honestly", () => {
    expect(countText(run({ total: 12, rows: Array(12).fill(run().rows[0]) }))).toBe("12 rows");
    expect(countText(run({ total: 1, rows: [run().rows[0]] }))).toBe("1 row");
    expect(countText(run({ total: 12, rows: Array(10).fill(run().rows[0]) }))).toBe("10 of 12");
    const groups = Array(5).fill({ property: "status", value: { t: "null" }, count: 2, summaries: [] });
    expect(countText(run({ total: 11, rows: Array(11).fill(run().rows[0]), groups }))).toBe("11 rows · 5 groups");
    expect(countText(run({ total: 11, rows: Array(10).fill(run().rows[0]), groups: groups.slice(0, 1) }))).toBe("10 of 11 · 1 group");
  });
});

describe("copies", () => {
  it("CSV quotes what needs it and keeps raw values", () => {
    expect(toCsv(run())).toBe('file.name,status,due\r\nGarden shed,active,2026-12-14\r\nTax | 2026,"say ""hi""",\r\n');
  });
  it("CSV writes what a spreadsheet would run as a formula as text, cells and column names alike", () => {
    const hostile = ['=HYPERLINK("https://example.invalid","open")', "+1+1", "@SUM(A1)", "-2+3"];
    const csv = toCsv(run({ columns: ["=1+1"], rows: hostile.map((h, i) => ({ ...run().rows[0]!, path: `/Work/N${i}.md`, cells: [{ t: "text", v: h }] })) }));
    expect(csv.split("\r\n").filter((l) => l !== "")).toEqual(["'=1+1", `"'=HYPERLINK(""https://example.invalid"",""open"")"`, "'+1+1", "'@SUM(A1)", "'-2+3"]);
    expect(toCsv(run({ columns: ["n"], rows: [{ ...run().rows[0]!, cells: [{ t: "number", v: -5 }] }] }))).toBe("n\r\n-5\r\n");
  });
  it("Markdown keeps links as wikilinks and escapes pipes", () => {
    expect(toMarkdown(run(), "en-GB")).toBe(
      "| file.name | status | due |\n| --- | --- | --- |\n| [[Projects/Garden shed]] | active | 14 Dec 2026 |\n| [[Tax, 2026\\|Tax \\| 2026]] | say \"hi\" |  |\n",
    );
  });
});
