// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import type { Value } from "eidolon-core/query/value";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunRequest, Runner } from "./contract";
import { fakeRunner, RunnerContext } from "./fakeRunner";
import QueryEmbed, { QueryCard } from "./QueryEmbed";
import { projects, viewRun } from "./testFixtures";

afterEach(cleanup);

const Q = "/Work/Queries/Due in a month.md";
const p = (over: Partial<QueryParam> & { name: string }): QueryParam => ({ type: "text", required: false, default: null, options: [], min: null, max: null, description: null, ...over });
const PARAMS = [p({ name: "month", type: "number", required: true }), p({ name: "status", options: ["active", "waiting", "paused", "done"], default: { kind: "text", text: "active" } })];

function show(own: [string, Value][], props: { view?: string | null; onJump?(n: string): void; onAdd?(n: string): void } = {}) {
  const seen: RunRequest[] = [];
  const inner = fakeRunner({ [Q]: { views: { "By date": viewRun(projects), "By owner": viewRun(projects) } } });
  const runner: Runner = (r) => (seen.push(r), inner(r));
  render(
    <MemoryRouter>
      <RunnerContext.Provider value={runner}>
        <QueryEmbed path={Q} view={props.view ?? null} params={PARAMS} own={new Map(own)} onJump={props.onJump} onAdd={props.onAdd} />
      </RunnerContext.Provider>
    </MemoryRouter>,
  );
  return seen;
}

describe("QueryEmbed", () => {
  it("shows the results in the embed card with the argument line and its sources (E1, E2)", async () => {
    const onJump = vi.fn();
    const seen = show([["month", { kind: "number", number: 12 }]], { onJump });
    const card = screen.getByRole("region", { name: "Embedded query: Due in a month" });
    expect(within(card).getByRole("link", { name: /Due in a month/ })).toBeInTheDocument();
    const line = within(card).getByLabelText("Arguments");
    expect(line).toHaveTextContent("month12this note·statusactivedefault");
    expect(await within(card).findByRole("table")).toBeInTheDocument();
    expect(seen[0].args).toEqual({ month: "12" });
    await userEvent.click(within(line).getByRole("button", { name: /month/ }));
    expect(onJump).toHaveBeenCalledWith("month");
  });

  it("asks to add a missing parameter instead of running (E3)", async () => {
    const onAdd = vi.fn();
    const seen = show([], { onAdd });
    expect(screen.getByText(/Needs/)).toHaveTextContent("Needs month: add it to this note’s properties.");
    await userEvent.click(screen.getByRole("button", { name: "Add month" }));
    expect(onAdd).toHaveBeenCalledWith("month");
    expect(seen).toHaveLength(0);
  });

  it("names a wrong value's source (E4)", async () => {
    const onJump = vi.fn();
    show([["month", { kind: "number", number: 12 }], ["status", { kind: "text", text: "draft" }]], { onJump });
    expect(screen.getByText(/is ‘draft’ here/)).toHaveTextContent("status is ‘draft’ here, from this note’s own properties; the query allows active, waiting, paused, done.");
    await userEvent.click(screen.getByRole("button", { name: "Edit status" }));
    expect(onJump).toHaveBeenCalledWith("status");
  });

  it("shows only its pinned view, as a label (E5)", async () => {
    const seen = show([["month", { kind: "number", number: 12 }]], { view: "By owner" });
    expect(screen.getByRole("region", { name: "Embedded query: Due in a month › By owner" })).toBeInTheDocument();
    expect(await screen.findByRole("table", { name: /^By owner/ })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(seen[0].view).toBe("By owner");
  });
});

describe("QueryCard", () => {
  it("is a compact card to open the query (E7)", () => {
    render(<MemoryRouter><QueryCard path={Q} /></MemoryRouter>);
    expect(screen.getByRole("link")).toHaveTextContent("Due in a monthqueryOpen");
  });
});
