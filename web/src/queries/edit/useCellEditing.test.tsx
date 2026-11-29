// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../../test/app";
import BaseBlock from "../BaseBlock";
import type { RunRow } from "../contract";
import { fakeRunner, RunnerContext } from "../fakeRunner";
import { checkbox, row, text, viewRun } from "../testFixtures";
import { CellEditingContext, useCellEditing } from "./useCellEditing";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const Q = "/Work/Queries/Projects.md";

function show(rows: RunRow[], level: string, columns = ["file.name", "status", "formula.daysLeft", "done"]) {
  fakeApi({ "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3, level }]) });
  const runner = fakeRunner({ [Q]: { views: { Table: viewRun(rows, { columns }) } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CellEditingContext.Provider value={useCellEditing}>
          <RunnerContext.Provider value={runner}>
            <BaseBlock request={{ path: Q, args: {} }} />
          </RunnerContext.Provider>
        </CellEditingContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const shed = row("/Work/Shed.md", [text("active"), { t: "number", v: 15 }, checkbox(false)]);

describe("which cells are edited in place (V2)", () => {
  it("plain properties of notes the reader may write, with a real checkbox (V3); not formulas", async () => {
    show([shed], "write");
    expect(await screen.findByRole("button", { name: "Edit status: active" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "done" })).not.toBeChecked();
    expect(screen.queryByRole("button", { name: /^Edit .*daysLeft/ })).toBeNull();
  });

  it("nothing in a vault the reader may only read", async () => {
    show([shed], "read");
    expect(await screen.findByRole("cell", { name: "active" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("not an attachment's row, nor an error cell", async () => {
    show([row("/Work/plan.pdf", [text("active"), { t: "null" }, { t: "error", message: "No such function" }])], "write");
    expect(await screen.findByRole("cell", { name: "active" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
  });

  it("the host's word, where it says, wins", async () => {
    show([{ ...shed, editable: [false, false, false, true] }], "write");
    expect(await screen.findByRole("checkbox", { name: "done" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit status: active" })).toBeNull();
  });
});
