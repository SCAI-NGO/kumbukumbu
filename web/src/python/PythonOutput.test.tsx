// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { serialiseTable, type Table } from "../note/blocks/tableModel";
import type { Frame } from "./columns";
import { PythonOutput, type OutputItem } from "./PythonOutput";

afterEach(cleanup);

const frame = (n: number): Frame => ({
  columns: [
    { name: "run", kind: "number", values: Array.from({ length: n }, (_, i) => i + 1) },
    { name: "T", kind: "number", values: Array.from({ length: n }, (_, i) => (i * 37) % 700) },
  ],
});
const table = (n: number): OutputItem => ({ kind: "table", frame: frame(n), total: n, totalColumns: 2 });
const show = (items: OutputItem[], onInsert?: (t: Table) => Promise<string>) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PythonOutput items={items} actions={{ notePath: "/Lab/Run.md", ...(onInsert ? { onInsert } : {}) }} />
    </QueryClientProvider>,
  );
const bodyRows = () => within(screen.getAllByRole("rowgroup")[1]).getAllByRole("row");
const firstCells = () => bodyRows().map((r) => within(r).getAllByRole("cell")[0].textContent);

describe("a DataFrame's output (ADR 0113)", () => {
  it("shows 100 rows a page, and pages on", async () => {
    show([table(250)]);
    expect(firstCells().length).toBe(100);
    expect(screen.getByText("Rows 1–100 of 250")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(firstCells()[0]).toBe("101");
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(firstCells().length).toBe(50);
  });

  it("sorts by a column and filters, as a table's Read view", async () => {
    show([table(20)]);
    const ts = () => bodyRows().map((r) => Number(within(r).getAllByRole("cell")[1].textContent));
    await userEvent.click(screen.getByRole("button", { name: "Sort by ‘T’" }));
    await userEvent.click(screen.getByRole("button", { name: /^Sorted by ‘T’, ascending/ }));
    expect(ts()).toEqual([...ts()].sort((a, b) => b - a));
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    await userEvent.type(screen.getByRole("searchbox", { name: /^Filter ‘run’/ }), ">18");
    expect(firstCells().sort()).toEqual(["19", "20"]);
  });

  it("inserts the rows as shown as a table", async () => {
    const onInsert = vi.fn(async (_table: Table) => "Inserted below the block.");
    show([table(3)], onInsert);
    await userEvent.click(screen.getByRole("button", { name: "Insert as table" }));
    expect(serialiseTable(onInsert.mock.calls[0]![0]!)).toContain("| run | T |");
    expect(await screen.findByText("Inserted below the block.")).toBeTruthy();
  });

  it("offers no Insert where the note can't be written", () => {
    show([table(3)]);
    expect(screen.queryByRole("button", { name: "Insert as table" })).toBeNull();
    expect(screen.getByRole("button", { name: "Chart…" })).toBeTruthy();
  });

  it("draws kumbu.chart()'s chart with the tables' renderer", () => {
    const item: OutputItem = { kind: "chart", frame: frame(5), total: 5, chart: { type: "xy", title: "Burner", x: "run", series: [["T", ""]], lines: [{ label: "target", value: 690 }] } };
    show([item]);
    expect(screen.getByRole("img", { name: "Burner" })).toBeTruthy();
  });
});
