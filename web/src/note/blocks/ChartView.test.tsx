// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ChartView from "./ChartView";
import { parseTable, serialiseTable, type Table } from "./tableModel";

const put = vi.hoisted(() => vi.fn());
vi.mock("../../upload/putFile", () => ({ putFile: put }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const source = "| Month | Sales | Cost |\n|---|---|---|\n| Jan | 3 | 1 |\n| Feb | 4 | 2 |";

function open(text = source) {
  const seen: Table[] = [];
  function Host() {
    const [table, setTable] = useState(() => parseTable(text));
    return (
      <ChartView
        table={table}
        name="Budget"
        path="/Work/plans/Budget.md"
        onChange={(t) => {
          seen.push(t);
          setTable(t);
        }}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Host />
    </QueryClientProvider>,
  );
  return { last: () => serialiseTable(seen[seen.length - 1]), changes: () => seen.length };
}

describe("the chart view", () => {
  it("shows a first guess without writing it, as a picture with a text alternative", () => {
    const { changes } = open();
    expect(changes()).toBe(0);
    expect(screen.getByRole("img", { name: "Bar chart" })).toBeInTheDocument();
  });

  it("folds the chart's data above it: a click keeps it open until the next, a mouse over it shows it while there", async () => {
    open();
    const toggle = screen.getByRole("button", { name: "Chart data" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("table", { name: "Chart data" })).toBeNull();
    expect(toggle.compareDocumentPosition(screen.getByRole("img", { name: "Bar chart" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const data = screen.getByRole("table", { name: "Chart data" });
    expect(within(data).getAllByRole("row").map((r) => r.textContent)).toEqual(["MonthSalesCost", "Jan31", "Feb42"]);
    await userEvent.click(toggle);
    expect(screen.queryByRole("table", { name: "Chart data" })).toBeNull();

    await userEvent.unhover(toggle);
    await userEvent.hover(toggle);
    expect(screen.getByRole("table", { name: "Chart data" })).toBeInTheDocument();
    await userEvent.unhover(toggle);
    expect(screen.queryByRole("table", { name: "Chart data" })).toBeNull();
  });

  it("writes the chart into the table's settings once something is chosen", async () => {
    const { last } = open();
    await userEvent.click(screen.getByRole("radio", { name: "Line" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Cost" }));
    expect(last()).toBe('<!-- kumbu:table\nchart:\n  type: line\n  x: Month\n  series:\n    Sales: "#257de0"\n-->\n' + source);
    expect(screen.getByRole("img", { name: "Line chart" })).toBeInTheDocument();
  });

  it("takes a title and an x column", async () => {
    const { last } = open();
    await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "Q1");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "X axis" }), "Row number");
    expect(last()).toContain("  title: Q1\n");
    expect(last()).not.toContain("  x:");
    expect(screen.getByRole("checkbox", { name: "Month" })).not.toBeChecked();
  });

  it("sets the Y axis's own ends, empty being auto, and says where they can't be", async () => {
    const { last } = open();
    await userEvent.type(screen.getByRole("textbox", { name: "Min" }), "0");
    await userEvent.type(screen.getByRole("textbox", { name: "Max" }), "7,5");
    expect(last()).toContain("  y:\n    min: 0\n    max: 7.5\n");
    await userEvent.clear(screen.getByRole("textbox", { name: "Max" }));
    expect(last()).toContain("  y:\n    min: 0\n-->");
    await userEvent.type(screen.getByRole("textbox", { name: "Max" }), "x");
    expect(screen.getByText("Write a number, such as 0 or 2.5, or leave it empty for auto.")).toBeInTheDocument();
    await userEvent.clear(screen.getByRole("textbox", { name: "Min" }));
    await userEvent.clear(screen.getByRole("textbox", { name: "Max" }));
    expect(last()).not.toContain("y:");
  });

  it("puts a line's series on the right axis, which has ends of its own", async () => {
    const { last } = open();
    expect(screen.queryByRole("combobox", { name: "Axis of Cost" })).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Line" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Axis of Cost" }), "Right");
    expect(last()).toContain('  series:\n    Sales: "#257de0"\n    Cost: "#f47230"\n  axis:\n    Cost: right\n');
    const right = screen.getByRole("group", { name: "Right Y axis" });
    await userEvent.type(within(right).getByRole("textbox", { name: "Max" }), "10");
    await userEvent.type(within(screen.getByRole("group", { name: "Left Y axis" })).getByRole("textbox", { name: "Min" }), "0");
    expect(last()).toContain("  y:\n    min: 0\n  axis:\n    Cost: right\n  y2:\n    max: 10\n");
    expect(screen.getByRole("img", { name: "Line chart" })).toHaveAccessibleDescription(/Cost on the right axis\./);
    await userEvent.click(screen.getByRole("radio", { name: "Bar" }));
    expect(screen.queryByRole("group", { name: "Right Y axis" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Axis of Cost" })).toBeNull();
  });

  it("turns a pie, and only a pie", async () => {
    const { last } = open();
    expect(screen.queryByRole("slider", { name: "Rotation" })).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Pie" }));
    fireEvent.change(screen.getByRole("slider", { name: "Rotation" }), { target: { value: "90" } });
    expect(last()).toContain("  x: Month\n  rotation: 90\n");
    fireEvent.change(screen.getByRole("slider", { name: "Rotation" }), { target: { value: "0" } });
    expect(last()).not.toContain("rotation");
  });

  it("removes the chart", async () => {
    const { last } = open('<!-- kumbu:table\nchart:\n  type: pie\n  x: Month\n  series:\n    Sales: "#257de0"\n-->\n' + source);
    await userEvent.click(screen.getByRole("button", { name: "Remove chart" }));
    expect(last()).toBe(source);
  });

  it("saves the SVG next to the note, and asks before replacing one that is there", async () => {
    put.mockResolvedValueOnce({ kind: "conflict", current: { version: "7" } }).mockResolvedValueOnce({ kind: "replaced", state: {} });
    open();
    await userEvent.click(screen.getByRole("button", { name: "Save SVG next to note" }));
    expect(put).toHaveBeenCalledWith("Work", "plans/Budget chart.svg", expect.anything());
    const svg = new TextDecoder().decode(put.mock.calls[0][2] as Uint8Array);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    await userEvent.click(await screen.findByRole("button", { name: "Replace" }));
    expect(put).toHaveBeenLastCalledWith("Work", "plans/Budget chart.svg", expect.anything(), "7");
    expect(await screen.findByText("Saved as Budget chart.svg")).toBeInTheDocument();
  });
});
