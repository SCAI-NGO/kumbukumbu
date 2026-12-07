// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import BaseBlock from "./BaseBlock";
import { fakeRunner, RunnerContext } from "./fakeRunner";
import { projects, viewRun } from "./testFixtures";

const Q = "/Work/Queries/Projects.md";
const runner = fakeRunner({ [Q]: { views: { Due: viewRun(projects), Plain: viewRun(projects) } } });

const charted = ["views:", "  - type: table", "    name: Due", "    chart:", "      type: bar", "      title: Days left", "      x: file.name", "      series:", '        daysLeft: "#00b894"', "  - type: table", "    name: Plain", ""].join("\n");

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function show(props: Partial<Parameters<typeof BaseBlock>[0]> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <RunnerContext.Provider value={runner}>
          <BaseBlock request={{ path: Q, args: {} }} yaml={charted} {...props} />
        </RunnerContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("a query result as a chart (ADR 0063)", () => {
  it("shows a view with a chart as its chart, its data as a table it unfolds, and its rows on Table", async () => {
    show();
    const picture = await screen.findByRole("img", { name: "Days left" });
    expect(picture.querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Chart" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Chart data" }));
    const data = screen.getByRole("table", { name: "Chart data" });
    expect(within(data).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["file.name", "daysLeft"]);
    expect(within(data).getByRole("rowheader", { name: "Garden shed rebuild" })).toBeInTheDocument();
    expect(screen.queryByText(/Charts are a sketch|Preview/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("table", { name: "Due · 3 rows" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Days left" })).not.toBeInTheDocument();
  });

  it("shows a view without a chart as its table, and on Chart a first guess, which needs no saving", async () => {
    show({ request: { path: Q, view: "Plain", args: {} }, onSaveChart: vi.fn() });
    await screen.findByRole("table", { name: "Plain · 3 rows" });
    await userEvent.click(screen.getByRole("button", { name: "Chart" }));
    expect(screen.getByRole("img", { name: "XY chart" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save to query" })).not.toBeInTheDocument();
  });

  it("keeps a change to the chart on this screen until Save writes it into the view", async () => {
    const onSaveChart = vi.fn().mockResolvedValue(null);
    show({ request: { path: Q, view: "Plain", args: {} }, onSaveChart });
    await screen.findByRole("table", { name: "Plain · 3 rows" });
    await userEvent.click(screen.getByRole("button", { name: "Chart" }));
    await userEvent.click(screen.getByRole("radio", { name: "Line" }));
    expect(screen.getByText(/isn’t saved/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Save to query" }));
    expect(onSaveChart).toHaveBeenCalledWith(1, { type: "line", title: "", x: "due", series: [["daysLeft", "#257de0"]] });
    expect(screen.queryByText(/isn’t saved/)).not.toBeInTheDocument();
  });

  it("says why a save didn't happen, and keeps the change", async () => {
    const onSaveChart = vi.fn().mockResolvedValue("The note changed since; open it again.");
    show({ onSaveChart });
    await userEvent.click(await screen.findByRole("button", { name: "Remove chart" }));
    await userEvent.click(screen.getByRole("button", { name: "Save to query" }));
    expect(onSaveChart).toHaveBeenCalledWith(0, null);
    expect(screen.getByText("The note changed since; open it again.")).toBeInTheDocument();
    expect(screen.getByText(/isn’t saved/)).toBeInTheDocument();
  });

  it("lets a reader who may not write the note try charts out, without Save", async () => {
    show({ request: { path: Q, view: "Plain", args: {} } });
    await screen.findByRole("table", { name: "Plain · 3 rows" });
    await userEvent.click(screen.getByRole("button", { name: "Chart" }));
    await userEvent.click(screen.getByRole("radio", { name: "Bar" }));
    expect(screen.getByText(/stays on this screen/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save to query" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /next to note/ })).not.toBeInTheDocument();
  });

  it("offers no Save where the view isn’t written in the base", async () => {
    show({ yaml: "filters: file.hasTag(\"x\")\n", request: { path: Q, view: "Plain", args: {} }, onSaveChart: vi.fn() });
    await screen.findByRole("table", { name: "Plain · 3 rows" });
    await userEvent.click(screen.getByRole("button", { name: "Chart" }));
    await userEvent.click(screen.getByRole("radio", { name: "Bar" }));
    expect(screen.queryByRole("button", { name: "Save to query" })).not.toBeInTheDocument();
  });
});
