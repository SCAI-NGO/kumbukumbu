// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import MarkdownView from "./MarkdownView";
import { ReadActionsContext } from "./ReadActions";

const table = ["| Engine | Temp |", "| - | - |", "| b | 690 |", "| a | 1200 |", "| c | 550 |"].join("\n");
const summed = ["<!-- kumbu:table", "summaries:", "  Temp: Sum", "-->", "| Engine | Temp |", "| - | - |", "| b | 690 |", "| a | 1200 |", "| c | 550 |"].join("\n");
const formulas = ["<!-- kumbu:table", "formulas:", "  Double: Temp * 2", "-->", "| Temp | Double |", "| - | - |", "| 9 | |", "| 10 | |", "| 1 | |"].join("\n");

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function show(source: string, withActions = true) {
  const view = <MarkdownView source={source} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} path="/Work/Plan.md" />;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{withActions ? <ReadActionsContext.Provider value={{ content: source, noteLink: () => "[[Plan]]" }}>{view}</ReadActionsContext.Provider> : view}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const column = (c: number) => within(screen.getByRole("table")).getAllByRole("row").slice(1).filter((r) => !r.closest("thead")).map((r) => within(r).getAllByRole("cell")[c].textContent);

describe("A table sorted and filtered in Read mode", () => {
  it("sorts by a column up, down and back, numbers as numbers, and marks the header", async () => {
    const user = userEvent.setup();
    show(table);
    await user.click(screen.getByRole("button", { name: "Sort by ‘Temp’" }));
    expect(column(1)).toEqual(["550", "690", "1200"]);
    expect(screen.getByRole("columnheader", { name: /Temp/ })).toHaveAttribute("aria-sort", "ascending");
    await user.click(screen.getByRole("button", { name: /Sorted by ‘Temp’, ascending/ }));
    expect(column(1)).toEqual(["1200", "690", "550"]);
    await user.click(screen.getByRole("button", { name: /Sorted by ‘Temp’, descending/ }));
    expect(column(0)).toEqual(["b", "a", "c"]);
  });

  it("keeps the sort on this device, by the note and the table's columns", async () => {
    const user = userEvent.setup();
    show(table);
    await user.click(screen.getByRole("button", { name: "Sort by ‘Engine’" }));
    cleanup();
    show(table);
    expect(column(0)).toEqual(["a", "b", "c"]);
  });

  it("filters rows by a column, says how many show, and clears", async () => {
    const user = userEvent.setup();
    show(table);
    await user.click(screen.getByRole("button", { name: "Filter rows" }));
    await user.type(screen.getByRole("searchbox", { name: /Filter ‘Temp’/ }), ">=690");
    expect(column(0)).toEqual(["b", "a"]);
    expect(screen.getByRole("status")).toHaveTextContent("2 of 3 rows");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(column(0)).toEqual(["b", "a", "c"]);
  });

  it("sorts formula columns by their computed values, which the note's order computed", async () => {
    const user = userEvent.setup();
    show(formulas);
    await user.click(screen.getByRole("button", { name: "Sort by ‘Double’" }));
    expect(column(1)).toEqual(["2", "18", "20"]);
  });

  it("sums up only the rows a filter lets through, as a spreadsheet's total row", async () => {
    const user = userEvent.setup();
    show(summed);
    const foot = () => screen.getByRole("table").querySelector("tfoot")!.textContent;
    expect(foot()).toContain("2440");
    await user.click(screen.getByRole("button", { name: "Filter rows" }));
    await user.type(screen.getByRole("searchbox", { name: /Filter ‘Temp’/ }), ">600");
    expect(foot()).toContain("1890");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(foot()).toContain("2440");
  });

  it("shows the table as written where it has no Read mode buttons", () => {
    show(table, false);
    expect(screen.queryByRole("button", { name: /Sort by/ })).toBeNull();
    expect(column(0)).toEqual(["b", "a", "c"]);
  });
});
