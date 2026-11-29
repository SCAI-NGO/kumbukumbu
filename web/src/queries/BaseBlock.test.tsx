// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import BaseBlock from "./BaseBlock";
import type { RunOutcome, RunRequest, Runner } from "./contract";
import { fakeRunner, RunnerContext, type Fixture } from "./fakeRunner";
import { many, projects, row, text, viewRun } from "./testFixtures";

const Q = "/Work/Queries/Projects.md";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function show(runner: Runner, props: Partial<Parameters<typeof BaseBlock>[0]> = {}) {
  return render(
    <MemoryRouter>
      <RunnerContext.Provider value={runner}>
        <BaseBlock request={{ path: Q, args: {} }} {...props} />
      </RunnerContext.Provider>
    </MemoryRouter>,
  );
}

/** A runner that records each request and answers only when the test says so. */
function manual() {
  const calls: { request: RunRequest; resolve(o: RunOutcome): void; stopped: boolean }[] = [];
  const runner: Runner = (request) => {
    let resolve!: (o: RunOutcome) => void;
    const result = new Promise<RunOutcome>((r) => (resolve = r));
    const call = { request, resolve, stopped: false };
    calls.push(call);
    return {
      result,
      stop: () => {
        call.stopped = true;
        resolve({ stopped: true });
      },
    };
  };
  return { runner, calls };
}

const fixture = (f: Fixture) => fakeRunner({ [Q]: f });

describe("BaseBlock", () => {
  it("shows the result as a table with a caption, column and row headers", async () => {
    show(fixture({ views: { Table: viewRun(projects) } }));
    const table = await screen.findByRole("table", { name: "Table · 3 rows" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["file.name", "status", "due", "daysLeft"]);
    const first = within(table).getByRole("rowheader", { name: "Garden shed rebuild" });
    expect(within(first).getByRole("link", { name: "Garden shed rebuild" })).toBeInTheDocument();
    expect(screen.getByText("3 rows", { selector: "header *" })).toBeInTheDocument();
    // Numbers line up at the end, in tabular figures.
    expect(within(table).getByText("15").closest("td")).toHaveClass("text-right", "tabular-nums");
    // A single view is a plain label, not tabs.
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("announces the count in its live region", async () => {
    show(fixture({ views: { Table: viewRun(projects) } }));
    await screen.findByRole("table");
    expect(screen.getByRole("status")).toHaveTextContent("3 rows");
  });

  it("asks for 50 rows and offers Show all N, which runs again for all of them (F5)", async () => {
    const { runner, calls } = manual();
    show(runner);
    expect(calls[0].request.rows).toBe(50);
    await act(async () => calls[0].resolve({ run: { ...viewRun(many(50), { total: 60 }), view: "Table", views: ["Table"] } }));
    expect(screen.getByText("50 of 60", { selector: "header *" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show all 60" }));
    expect(calls[1].request.rows).toBe(60);
  });

  it("says 10 of 12 for the view's own limit and shows all for this screen only (F9)", async () => {
    const { runner, calls } = manual();
    show(runner);
    // The block asked for 50; the view's limit of 10 cuts what it shows.
    await act(async () => calls[0].resolve({ run: { ...viewRun(many(12), { limit: 10 }), view: "Table", views: ["Table"] } }));
    expect(screen.getAllByRole("rowheader")).toHaveLength(10);
    expect(screen.getByText("10 of 12", { selector: "header *" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show all 12" }));
    expect(calls[1].request.rows).toBe(12);
    await act(async () => calls[1].resolve({ run: { ...viewRun(many(12), { limit: 10 }), view: "Table", views: ["Table"] } }));
    expect(screen.getAllByRole("rowheader")).toHaveLength(12);
    expect(screen.getByText("12 rows", { selector: "header *" })).toBeInTheDocument();
  });

  it("switches views with tabs and the arrow keys, running the chosen one", async () => {
    const user = userEvent.setup();
    show(fixture({ views: { "By date": viewRun(projects), "By owner": viewRun(projects.slice(0, 1)) } }));
    const tabs = await screen.findByRole("tablist", { name: "Views" });
    const byDate = within(tabs).getByRole("tab", { name: "By date" });
    expect(byDate).toHaveAttribute("aria-selected", "true");
    await user.click(byDate);
    await user.keyboard("{ArrowRight}");
    const byOwner = within(tabs).getByRole("tab", { name: "By owner" });
    expect(byOwner).toHaveAttribute("aria-selected", "true");
    expect(byOwner).toHaveFocus();
    expect(await screen.findByRole("table", { name: "By owner · 1 row" })).toBeInTheDocument();
  });

  it("offers the views as a select from four on", async () => {
    const v = viewRun(projects);
    show(fixture({ views: { A: v, B: v, C: v, D: v } }));
    const select = await screen.findByRole("combobox", { name: "View" });
    await userEvent.selectOptions(select, "C");
    expect(await screen.findByRole("table", { name: "C · 3 rows" })).toBeInTheDocument();
  });

  it("shows only its pinned view, as a label", async () => {
    const v = viewRun(projects);
    show(fixture({ views: { A: v, B: v } }), { request: { path: Q, view: "B", args: {} }, pinned: true });
    expect(await screen.findByRole("table", { name: "B · 3 rows" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("expands its warnings in place", async () => {
    const warning = { code: "view-type", message: "Cards view arrives in Kumbu² 1.0; shown as a table until then.", view: "Table", expression: null, position: 120, notes: null, noteCount: null };
    const onGoTo = vi.fn();
    show(fixture({ views: { Table: viewRun(projects, { warnings: [warning] }) } }), { onGoTo });
    const badge = await screen.findByRole("button", { name: "1 warning" });
    expect(badge).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(badge);
    expect(badge).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(warning.message)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Go to the code" }));
    expect(onGoTo).toHaveBeenCalledWith(120);
  });

  it("lists the notes a type mismatch names (T1)", async () => {
    const warning = { code: "type-mismatch", message: "due: 1 value isn't a date", view: null, expression: null, position: null, notes: [{ path: "/Work/Bike tune-up.md", value: "next spring" }], noteCount: 1 };
    show(fixture({ views: { Table: viewRun(projects, { warnings: [warning] }) } }));
    await userEvent.click(await screen.findByRole("button", { name: "1 warning" }));
    expect(screen.getByRole("link", { name: "Bike tune-up" })).toBeInTheDocument();
    expect(screen.getByText("‘next spring’")).toBeInTheDocument();
  });

  it("opens an error cell's message on a tap, in a row under it (F3)", async () => {
    const rows = [row("/Work/Bike tune-up.md", [text("active"), { t: "error", message: "due holds the text “next spring”, not a date." }, { t: "null" }])];
    show(fixture({ views: { Table: viewRun(rows) } }));
    const cell = await screen.findByRole("button", { name: "Error: due holds the text “next spring”, not a date." });
    expect(cell).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(cell);
    expect(cell).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/in Bike tune-up/)).toBeInTheDocument();
  });

  it("keeps the old result dimmed while it runs, and shows Running and Stop only after 300 ms (F6)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { runner, calls } = manual();
    show(runner);
    await act(async () => calls[0].resolve({ run: { ...viewRun(projects), view: "Table", views: ["Table"] } }));
    await act(async () => screen.getByRole("button", { name: "Block menu" }).click());
    await act(async () => screen.getByRole("menuitem", { name: "Refresh" }).click());
    expect(calls).toHaveLength(2);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(300));
    expect(screen.getByRole("status")).toHaveTextContent("Running…");
    await act(async () => screen.getByRole("button", { name: "Stop" }).click());
    expect(calls[1].stopped).toBe(true);
    expect(screen.getByText("Stopped. Showing the previous result.")).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("cancels the run before when it runs again", async () => {
    const { runner, calls } = manual();
    const view = render(
      <MemoryRouter>
        <RunnerContext.Provider value={runner}>
          <BaseBlock request={{ path: Q, args: { month: "11" } }} />
        </RunnerContext.Provider>
      </MemoryRouter>,
    );
    view.rerender(
      <MemoryRouter>
        <RunnerContext.Provider value={runner}>
          <BaseBlock request={{ path: Q, args: { month: "12" } }} />
        </RunnerContext.Provider>
      </MemoryRouter>,
    );
    expect(calls).toHaveLength(2);
    expect(calls[0].stopped).toBe(true);
    expect(calls[1].request.args).toEqual({ month: "12" });
  });

  it("says when no rows match", async () => {
    show(fixture({ views: { Table: viewRun([]) } }));
    expect(await screen.findByText("No rows match.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("No rows match");
  });

  it("shows a whole-call failure as a card, with Show code for a syntax error", async () => {
    const onShowCode = vi.fn();
    show(fixture({ failure: { code: "syntax", message: "Use == to compare.", position: 42, param: null } }), { onShowCode });
    expect(await screen.findByText("Use == to compare.")).toBeInTheDocument();
    expect(screen.getByText("syntax")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show code" }));
    expect(onShowCode).toHaveBeenCalledWith(42);
  });

  it("explains too-large in words, and that a limit doesn't help", async () => {
    show(fixture({ failure: { code: "too-large", message: "budget", position: null, param: null } }));
    expect(await screen.findByText(/This query does more work than Kumbu² allows\. Narrow its filters\. A limit doesn't help/)).toBeInTheDocument();
  });

  it("says a meaning query needs a connection offline", async () => {
    show(fixture({ failure: { code: "meaning-offline", message: "offline", position: null, param: null } }));
    expect(await screen.findByText("Needs a connection")).toBeInTheDocument();
  });

  it("says a vault not kept on this device needs a connection, in the router's words", async () => {
    const message = "This vault isn't kept on this device: its queries run when you're online.";
    show(fixture({ failure: { code: "offline", message, position: null, param: null } }));
    expect(await screen.findByText("Needs a connection")).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
  });

  it("says when the device's copy is behind", async () => {
    show(fixture({ views: { Table: viewRun(projects, { asOf: "2026-11-29T20:05:00" }) } }));
    expect(await screen.findByText(/as of 20:05/)).toBeInTheDocument();
  });

  it("copies the table as CSV and as Markdown from its menu", async () => {
    const user = userEvent.setup();
    show(fixture({ views: { Table: viewRun(projects.slice(0, 1)) } }));
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Block menu" }));
    await user.click(screen.getByRole("menuitem", { name: "Copy as CSV" }));
    expect(await navigator.clipboard.readText()).toBe("file.name,status,due,daysLeft\r\nGarden shed rebuild,active,2026-12-14,15\r\n");
    await user.click(screen.getByRole("button", { name: "Block menu" }));
    await user.click(screen.getByRole("menuitem", { name: "Copy as Markdown table" }));
    expect(await navigator.clipboard.readText()).toMatch(/^\| file\.name \| status \| due \| daysLeft \|\n\| --- /);
  });

  it("offers Make into query and Copy as command only where they apply", async () => {
    const onMakeIntoQuery = vi.fn();
    const user = userEvent.setup();
    const { unmount } = show(fixture({ views: { Table: viewRun(projects) } }), { onMakeIntoQuery });
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Block menu" }));
    expect(screen.queryByRole("menuitem", { name: "Copy as command" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Make into query" }));
    expect(onMakeIntoQuery).toHaveBeenCalled();
    unmount();
    show(fixture({ views: { Table: viewRun(projects) } }), { command: 'query execute "Queries/Projects" --param month=12' });
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Block menu" }));
    expect(screen.queryByRole("menuitem", { name: "Make into query" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Copy as command" }));
    expect(await navigator.clipboard.readText()).toBe('query execute "Queries/Projects" --param month=12');
  });

  it("opens a row's menu with the menu key on its link (F8)", async () => {
    const user = userEvent.setup();
    show(fixture({ views: { Table: viewRun(projects) } }));
    const name = await screen.findByRole("link", { name: "Garden shed rebuild" });
    name.focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    const menu = screen.getByRole("menu", { name: "Garden shed rebuild" });
    expect(within(menu).getByRole("menuitem", { name: "Open" })).toBeInTheDocument();
  });

  it("asks for a missing parameter instead of running (G4)", () => {
    const { runner, calls } = manual();
    show(runner, { blocked: { verb: "Fill in", param: "month" } });
    expect(calls).toHaveLength(0);
    expect(screen.getByText(/to see results\./, { selector: "p" })).toHaveTextContent("Fill in month to see results.");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("keeps the last result, dimmed, while a parameter is wrong (G7)", async () => {
    const { runner, calls } = manual();
    const view = show(runner);
    await act(async () => calls[0].resolve({ run: { ...viewRun(projects), view: "Table", views: ["Table"] } }));
    view.rerender(
      <MemoryRouter>
        <RunnerContext.Provider value={runner}>
          <BaseBlock request={{ path: Q, args: {} }} blocked={{ verb: "Fix", param: "month" }} />
        </RunnerContext.Provider>
      </MemoryRouter>,
    );
    expect(calls).toHaveLength(1);
    expect(screen.getByText(/to see results\./, { selector: "p" })).toHaveTextContent("Fix month to see results.");
    expect(screen.getByRole("table")).toBeInTheDocument();
  });
});
