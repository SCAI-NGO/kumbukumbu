// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render } from "@testing-library/react";
import ReactMarkdown from "react-markdown";
import { MemoryRouter } from "react-router-dom";
import remarkGfm from "remark-gfm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MarkdownView from "../MarkdownView";
import { remarkTableFormats } from "./remarkTableFormats";
import { computeNote, computeTables, type TableSource } from "./tableFormulas";

vi.mock("./tableFormulas", async (importOriginal) => {
  const real = await importOriginal<typeof import("./tableFormulas")>();
  return { ...real, computeNote: vi.fn(real.computeNote) };
});

afterEach(cleanup);

const NOW = "2026-11-30T12:00:00";

const source = (formula: string, rows: number): TableSource => ({
  id: null,
  header: ["A", "B"],
  rows: Array.from({ length: rows }, () => ["1", ""]),
  formats: [],
  formulas: [["B", formula]],
  summaries: [],
});

describe("a note's tables share one budget", () => {
  it("computes the first tables and gives the later ones the budget's error, rather than a budget each", { timeout: 60_000 }, () => {
    // About half the steps one expression may take, so each table alone is fine and no table's own budget stops it.
    const ten = "[1,2,3,4,5,6,7,8,9,10]";
    const heavy = `${ten}.map(${ten}.map(${ten}.map(${ten}.map(${ten}.map(value + index))))).length`;
    const results = computeTables(Array.from({ length: 12 }, () => source(heavy, 1)), { content: "", now: NOW });
    expect(results[0].cells[0][1]).toMatchObject({ kind: "number", number: 10 });
    expect(results[11].cells[0][1]).toMatchObject({ kind: "error", message: expect.stringMatching(/steps/) });
  });

  it("adds up the size of the values over the note's tables too", () => {
    // 900,000 characters a cell: six of them fit in a table's size, twelve over two tables don't.
    const big = `"x".repeat(900000)`;
    const results = computeTables([source(big, 6), source(big, 6)], { content: "", now: NOW });
    expect(results[0].cells[0][1].kind).toBe("text");
    expect(results[1].cells[5][1]).toMatchObject({ kind: "error", message: expect.stringMatching(/grow past/) });
  });
});

describe("Read mode stops a note's tables past its time", () => {
  it("gives the cells it doesn't reach in time an error, and computes them where no time is set", () => {
    const tables = [source("A + 1", 2), source("A + 2", 1)];
    const late = computeTables(tables, { content: "", now: NOW, until: performance.now() - 1 });
    expect(late.flatMap((r) => r.cells.map((row) => row[1]))).toEqual(Array(3).fill(expect.objectContaining({ kind: "error", message: expect.stringMatching(/second/) })));
    expect(computeTables(tables, { content: "", now: NOW })[1].cells[0][1]).toMatchObject({ kind: "number", number: 3 });
  });

  it("keeps a note of many costly tables to about its time", { timeout: 60_000 }, () => {
    // Each table costs few steps but much time: the parts split("") builds count as one step for 64 of them.
    const formula = `"a".repeat(990).split("").map("a".repeat(990).split("").length).length`;
    const table = ["<!-- kumbu:table", "formulas:", `  B: ${JSON.stringify(formula)}`, "-->", "| A | B |", "| --- | --- |", ...Array(6).fill("| 1 | |"), "", ""].join("\n");
    const { results } = computeNote(table.repeat(12), NOW);
    expect(results![0].cells[0][1]).toMatchObject({ kind: "number", number: 990 });
    expect(results![11].cells[5][1]).toMatchObject({ kind: "error" });
  });
});

const note = (n: number) => ["<!-- kumbu:table", "formulas:", `  B: "A * ${n}"`, "-->", "| A | B |", "| --- | --- |", "| 2 | |", ""].join("\n");

describe("Read mode computes a note's tables once for its text", () => {
  const counted = vi.mocked(computeNote);
  beforeEach(() => {
    counted.mockClear();
  });

  const show = (text: string, now = NOW) => (
    <ReactMarkdown remarkPlugins={[remarkGfm, [remarkTableFormats, { locale: "en-GB", now }]] as never}>{text}</ReactMarkdown>
  );

  it("reuses the values on a render of the same text, and computes again when the text or the time changes", () => {
    const view = render(show(note(3)));
    view.rerender(show(note(3)));
    expect(counted).toHaveBeenCalledTimes(1);
    expect(view.container.querySelectorAll("td")[1].textContent).toBe("6");
    view.rerender(show(note(4)));
    expect(view.container.querySelectorAll("td")[1].textContent).toBe("8");
    view.rerender(show(note(4), "2026-11-30T12:01:00"));
    expect(counted).toHaveBeenCalledTimes(3);
  });

  it("doesn't compute again when the note's links arrive", () => {
    const text = note(5);
    const view = render(
      <MemoryRouter>
        <MarkdownView source={text} links={undefined} tasksDisabled onToggleTask={() => {}} />
      </MemoryRouter>,
    );
    view.rerender(
      <MemoryRouter>
        <MarkdownView source={text} links={[]} tasksDisabled onToggleTask={() => {}} />
      </MemoryRouter>,
    );
    expect(view.container.querySelectorAll("td")[1].textContent).toBe("10");
    expect(counted).toHaveBeenCalledTimes(1);
  });
});
