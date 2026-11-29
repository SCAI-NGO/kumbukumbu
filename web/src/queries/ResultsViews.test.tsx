// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BaseBlock, { type BaseBlockProps } from "./BaseBlock";
import type { Cell, QueryRun, RunOutcome, RunRequest, Runner } from "./contract";
import { RunnerContext } from "./fakeRunner";
import { num, projects, row, text, viewRun } from "./testFixtures";

const Q = "/Work/Queries/Projects.md";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function manual() {
  const calls: { request: RunRequest & { sort?: unknown }; resolve(o: RunOutcome): void }[] = [];
  const runner: Runner = (request) => {
    let resolve!: (o: RunOutcome) => void;
    const result = new Promise<RunOutcome>((r) => (resolve = r));
    calls.push({ request, resolve });
    return { result, stop: () => resolve({ stopped: true }) };
  };
  return { runner, calls };
}

function show(runner: Runner, props: Partial<BaseBlockProps> = {}) {
  return render(
    <MemoryRouter>
      <RunnerProvider runner={runner}>
        <BaseBlock request={{ path: Q, args: {} }} {...props} />
      </RunnerProvider>
    </MemoryRouter>,
  );
}
const RunnerProvider = ({ runner, children }: { runner: Runner; children: React.ReactNode }) => <RunnerContext.Provider value={runner}>{children}</RunnerContext.Provider>;

const answer = async (call: { resolve(o: RunOutcome): void }, run: Omit<QueryRun, "view" | "views">) =>
  act(async () => call.resolve({ run: { ...run, view: "Table", views: ["Table"] } }));

describe("sorting by header (R1)", () => {
  it("cycles ascending, descending and back, per device, and says so", async () => {
    const { runner, calls } = manual();
    show(runner);
    await answer(calls[0], viewRun(projects));
    const due = screen.getByRole("columnheader", { name: "due" });
    expect(due).not.toHaveAttribute("aria-sort");
    await userEvent.click(within(due).getByRole("button", { name: "due" }));
    expect(calls.at(-1)!.request.sort).toEqual({ column: "due", direction: "ASC" });
    await answer(calls.at(-1)!, viewRun(projects));
    expect(screen.getByRole("columnheader", { name: "due" })).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getByText(/Sorted by/)).toHaveTextContent("Sorted by due ↑ · this device only");
    await userEvent.click(screen.getByRole("button", { name: "due" }));
    expect(calls.at(-1)!.request.sort).toEqual({ column: "due", direction: "DESC" });
    await answer(calls.at(-1)!, viewRun(projects));
    expect(screen.getByRole("columnheader", { name: "due" })).toHaveAttribute("aria-sort", "descending");
    await userEvent.click(screen.getByRole("button", { name: "due" }));
    expect(calls.at(-1)!.request.sort).toBeUndefined();
    await answer(calls.at(-1)!, viewRun(projects));
    expect(screen.queryByText(/Sorted by/)).not.toBeInTheDocument();
  });

  it("remembers the sort on this device, for the note and the view, until Reset", async () => {
    const { runner, calls } = manual();
    const first = show(runner);
    await answer(calls[0], viewRun(projects));
    await userEvent.click(screen.getByRole("button", { name: "status" }));
    first.unmount();
    show(runner);
    expect(calls.at(-1)!.request.sort).toEqual({ column: "status", direction: "ASC" });
    await answer(calls.at(-1)!, viewRun(projects));
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(calls.at(-1)!.request.sort).toBeUndefined();
  });

  it("saves the sort to the query for a writer, naming the note in an embed (R2)", async () => {
    const { runner, calls } = manual();
    const onSaveSort = vi.fn();
    show(runner, { onSaveSort, saveLabel: "Save to Due in a month" });
    await answer(calls[0], viewRun(projects));
    await userEvent.click(screen.getByRole("button", { name: "due" }));
    await answer(calls.at(-1)!, viewRun(projects));
    await userEvent.click(screen.getByRole("button", { name: "Save to Due in a month" }));
    expect(onSaveSort).toHaveBeenCalledWith("Table", { column: "due", direction: "ASC" });
  });

  it("offers no Save to a reader", async () => {
    const { runner, calls } = manual();
    show(runner);
    await answer(calls[0], viewRun(projects));
    await userEvent.click(screen.getByRole("button", { name: "due" }));
    expect(screen.queryByRole("button", { name: /^Save/ })).not.toBeInTheDocument();
  });
});

const active: Cell = { t: "text", v: "active" };
const grouped = () => {
  const rows = [
    { ...row("/Work/A.md", [text("active"), { t: "null" }, num(10)]), group: 0 },
    { ...row("/Work/B.md", [text("active"), { t: "null" }, num(20)]), group: 0 },
    { ...row("/Work/C.md", [{ t: "null" }, { t: "null" }, { t: "error", message: "bad" }]), group: 1 },
  ];
  return viewRun(rows, {
    groups: [
      { property: "status", value: active, count: 2, summaries: [{ column: "daysLeft", fn: "Average", value: num(15), skipped: 0 }] },
      { property: "status", value: { t: "null" }, count: 1, summaries: [{ column: "daysLeft", fn: "Average", value: { t: "null" }, skipped: 1 }] },
    ],
    summaries: [{ column: "daysLeft", fn: "Average", value: num(15), skipped: 1 }],
  });
};

describe("groups and summaries (5.4)", () => {
  it("shows a header row per group, which collapses its rows, remembered on this device", async () => {
    const { runner, calls } = manual();
    const first = show(runner);
    await answer(calls[0], grouped());
    expect(screen.getByText("3 rows · 2 groups", { selector: "header *" })).toBeInTheDocument();
    const activeGroup = screen.getByRole("button", { name: "status active, 2 rows" });
    expect(activeGroup).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "status No value, 1 row" })).toBeInTheDocument();
    expect(screen.getByRole("rowheader", { name: "A" })).toBeInTheDocument();
    await userEvent.click(activeGroup);
    expect(activeGroup).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("rowheader", { name: "A" })).not.toBeInTheDocument();
    first.unmount();
    show(runner);
    await answer(calls.at(-1)!, grouped());
    expect(screen.getByRole("button", { name: "status active, 2 rows" })).toHaveAttribute("aria-expanded", "false");
  });

  it("sums up each group and all rows, and says what it skipped", async () => {
    const { runner, calls } = manual();
    show(runner);
    await answer(calls[0], grouped());
    const all = screen.getByRole("rowheader", { name: "All rows" }).closest("tr")!;
    expect(all).toHaveTextContent(/Average\s*15\s*· 1 skipped/);
    expect(screen.getAllByRole("rowheader", { name: "Summary" })).toHaveLength(2);
  });
});

describe("a collapsed group's summary", () => {
  it("moves into its header row, so it stays in sight", async () => {
    const { runner, calls } = manual();
    show(runner);
    await answer(calls[0], grouped());
    const header = () => screen.getByRole("button", { name: "status active, 2 rows" }).closest("tr")!;
    expect(header()).not.toHaveTextContent("Average");
    await userEvent.click(screen.getByRole("button", { name: "status active, 2 rows" }));
    expect(header()).toHaveTextContent(/Average\s*15/);
    expect(screen.getAllByRole("rowheader", { name: "Summary" })).toHaveLength(1);
  });
});

describe("large results in a query note (R6)", () => {
  it("shows 200 more in steps", async () => {
    const { runner, calls } = manual();
    show(runner, { growBy: 200 });
    await answer(calls[0], viewRun(projects, { total: 400 }));
    await userEvent.click(screen.getByRole("button", { name: "Show 200 more" }));
    expect(calls.at(-1)!.request.rows).toBe(203);
  });
});
