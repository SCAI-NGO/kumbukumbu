// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryListContext, type ListedQuery } from "../queries/queryList";
import QueryResults, { asksFor } from "./QueryResults";

afterEach(cleanup);

const lists: Record<string, ListedQuery[]> = {
  Work: [
    { path: "/Work/Queries/Due.md", title: "Due soon", sentence: "What is due in the next days.", params: [{ name: "days", type: "number", required: true }] },
    { path: "/Work/All.base", title: "All", sentence: null, params: [] },
  ],
  Home: [{ path: "/Home/Birthdays.md", title: "Birthdays", sentence: "Who has a birthday this month.", params: [{ name: "month", type: "number", required: true }, { name: "kind", type: "text", required: false }] }],
};

function show(text: string, onOpen = vi.fn()) {
  render(
    <QueryListContext.Provider value={{ use: (vaults) => vaults.flatMap((v) => lists[v] ?? []) }}>
      <QueryResults vaults={["Work", "Home"]} text={text} onOpen={onOpen} />
    </QueryListContext.Provider>,
  );
  return onOpen;
}

describe("the Queries filter of search (Q1)", () => {
  it("lists every vault's queries with their first sentence and what they ask for", () => {
    show("");
    const list = screen.getByRole("list", { name: "Queries" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((i) => within(i).getByRole("button").querySelector("span")!.textContent)).toEqual(["Due soon", "All", "Birthdays"]);
    expect(items[0]).toHaveTextContent("What is due in the next days.");
    expect(items[0]).toHaveTextContent("asks for days");
    expect(items[2]).toHaveTextContent("asks for month and kind");
  });

  it("narrows to the queries whose title, sentence or path has the words, and opens one", async () => {
    const onOpen = show("BIRTH");
    const list = screen.getByRole("list", { name: "Queries" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    await userEvent.click(within(list).getByRole("button", { name: /Birthdays/ }));
    expect(onOpen).toHaveBeenCalledWith("/Home/Birthdays.md");
  });

  it("says when no query matches", () => {
    show("nothing like it");
    expect(screen.getByText("No queries found.")).toBeInTheDocument();
  });

  it("names a query's parameters as a sentence", () => {
    expect(asksFor([])).toBeNull();
    expect(asksFor(["a", "b", "c"])).toBe("asks for a, b and c");
  });
});
