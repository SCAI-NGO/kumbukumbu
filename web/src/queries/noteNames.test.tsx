// SPDX-License-Identifier: AGPL-3.0-or-later
// A query note's parameters and views are named and shaped by whoever wrote the note: any name and any shape opens it.
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BaseBlock from "./BaseBlock";
import { fakeRunner, RunnerContext } from "./fakeRunner";
import { NoteBaseBlock, NoteQuery } from "./noteQuery";
import { argsOfSearch, missingParam } from "./params";
import { viewChart } from "./resultChart";
import { projects, viewRun } from "./testFixtures";

const Q = "/Team/Queries/Due.md";
const BLOCK = "```base\nviews:\n  - type: table\n    name: All\n```\n";
const query = (params: string) => `---\ntype: query\nparams:\n${params}\n---\n${BLOCK}`;
const param = (name: string, more = "") => `  ${name}:\n    type: text\n${more}`;
const runner = () => fakeRunner({ [Q]: { views: { All: viewRun(projects) } } });

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(content: string, search = "") {
  return render(
    <MemoryRouter initialEntries={[`/notes/Team/Queries/Due.md${search}`]}>
      <RunnerContext.Provider value={runner()}>
        <NoteQuery path={Q} content={content} body={BLOCK} inUrl>
          <NoteBaseBlock index={0} offset={0} />
        </NoteQuery>
      </RunnerContext.Provider>
    </MemoryRouter>,
  );
}

describe("Parameters named like members of every object", () => {
  it.each([
    ["constructor", param("constructor"), ""],
    ["hasOwnProperty", param("hasOwnProperty"), ""],
    ["a required __proto__", param("__proto__", "    required: true\n"), ""],
    ["a required toString", param("toString", "    required: true\n"), ""],
    ["a list valueOf", "  valueOf:\n    type: multitext\n", ""],
    ["a list toString with options", "  toString:\n    type: multitext\n    options: [a, b]\n", ""],
    ["__proto__ given by the link", param("__proto__"), "?__proto__=1"],
    ["toString given by the link", param("toString"), "?toString=1"],
    ["constructor given by the link", param("constructor"), "?constructor=1"],
  ])("open the note: %s", async (_, params, search) => {
    open(query(params), search);
    expect(await screen.findByRole("search", { name: "Parameters" })).toBeInTheDocument();
  });

  it("are read from a link as any other name, without touching shared objects", () => {
    const params = ["constructor", "__proto__"].map((name) => ({ name, type: "text", required: false, default: null, options: null, description: null }));
    const { args } = argsOfSearch(params as never, new URLSearchParams("constructor=1&__proto__=2&__proto__=3"));
    expect(Object.entries(args)).toEqual([
      ["constructor", ["1"]],
      ["__proto__", ["2", "3"]],
    ]);
    expect(({} as Record<string, unknown>).constructor).toBe(Object);
    expect(missingParam([{ ...params[1]!, required: true }] as never, {})).toBe("__proto__");
  });
});

describe("Views the app doesn't write itself", () => {
  it.each([
    ["views through an alias", "x: &v\n  - type: table\n    name: A\nviews: *v\n", "A"],
    ["one view through an alias", "x: &b\n  type: table\n  name: B\nviews:\n  - type: table\n    name: A\n  - *b\n", "B"],
    ["a view that is a text", "views:\n  - just a text\n", "View 1"],
    ["a view that is a list", "views:\n  - [a, b]\n", "View 1"],
  ])("give no chart for %s, without failing", (_, yaml, view) => {
    expect(() => viewChart(yaml, view)).not.toThrow();
  });

  it("show their table where the views are an alias", async () => {
    const aliased = "x: &v\n  - type: table\n    name: A\nviews: *v\n";
    render(
      <MemoryRouter>
        <RunnerContext.Provider value={fakeRunner({ [Q]: { views: { A: viewRun(projects) } } })}>
          <BaseBlock request={{ path: Q, args: {} }} yaml={aliased} />
        </RunnerContext.Provider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("table", { name: "A · 3 rows" })).toBeInTheDocument();
  });

  it("show a pinned view that is no map", () => {
    expect(() =>
      render(
        <MemoryRouter>
          <RunnerContext.Provider value={runner()}>
            <BaseBlock bare pinned request={{ path: Q, view: "View 1", args: {} }} yaml={"views:\n  - just a text\n"} />
          </RunnerContext.Provider>
        </MemoryRouter>,
      ),
    ).not.toThrow();
  });
});
