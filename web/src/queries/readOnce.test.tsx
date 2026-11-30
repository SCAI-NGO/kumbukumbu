// SPDX-License-Identifier: AGPL-3.0-or-later
// A query note's text is read on the page's own thread: once per text, however many parts of the page ask or render.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Query } from "eidolon-core/query/query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import BaseBlock from "./BaseBlock";
import { fakeRunner, RunnerContext } from "./fakeRunner";
import { readQuery } from "./noteQuery";
import * as resultChart from "./resultChart";
import { row, text, viewRun } from "./testFixtures";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const block = (name: string) => `\`\`\`base\nviews:\n  - type: table\n    name: ${name}\n\`\`\`\n`;

describe("reading a query note once per text", () => {
  it("reads the same text once, whoever asks", () => {
    const read = vi.spyOn(Query, "read");
    const content = `---\ntype: query\n---\n${block("Once")}`;
    const first = readQuery("/Work/Once.md", content);
    expect(readQuery("/Work/Once.md", content)).toBe(first);
    readQuery("/Work/Once.md", content);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads a changed text, or the same text under another path, again", () => {
    const read = vi.spyOn(Query, "read");
    readQuery("/Work/Twice.md", block("Twice"));
    readQuery("/Work/Twice.md", block("Twice again"));
    readQuery("/Work/Other.md", block("Twice again"));
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("a block reads its view's chart once for its text and view, not on every render", async () => {
    const viewChart = vi.spyOn(resultChart, "viewChart");
    const Q = "/Work/Chart.md";
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <RunnerContext.Provider value={fakeRunner({ [Q]: { views: { Table: viewRun([row("/Work/A.md", [text("x")])]) } } })}>
            <BaseBlock request={{ path: Q, args: {}, view: "Table" }} yaml={"views:\n  - type: table\n    name: Table\n"} />
          </RunnerContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(screen.getByText("1 row", { selector: "header *" })).toBeInTheDocument();
    expect(viewChart).toHaveBeenCalledTimes(1);
  });
});
