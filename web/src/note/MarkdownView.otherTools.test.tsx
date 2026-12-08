// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import MarkdownView from "./MarkdownView";

afterEach(cleanup);

function show(source: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <MarkdownView source={source} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} path="/Work/Plan.md" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Other tools' blocks (W13)", () => {
  it("shows a Dataview table as a card that points to queries, its source folded", async () => {
    show("```dataview\nTABLE status FROM #project\n```");
    const card = screen.getByRole("region", { name: "Written for Obsidian’s Dataview plugin" });
    expect(card).toHaveTextContent("Kumbu² doesn’t run it");
    expect(card).toHaveTextContent(/queries/);
    expect(screen.getByText("TABLE status FROM #project")).not.toBeVisible();
    await userEvent.setup().click(within(card).getByText("Source"));
    expect(screen.getByText("TABLE status FROM #project")).toBeVisible();
  });

  it("names DataviewJS and Tasks, without the pointer", () => {
    show("```dataviewjs\ndv.list([1])\n```\n\n```tasks\nnot done\n```");
    expect(screen.getByRole("region", { name: "Written for Obsidian’s Dataview plugin (JavaScript)" })).not.toHaveTextContent(/queries/);
    expect(screen.getByRole("region", { name: "Written for Obsidian’s Tasks plugin" })).toBeInTheDocument();
  });

  it("shows Templater's commands as chips, with no tag or link taken from them", () => {
    show("Created <% tp.date.now(\"YYYY\") %> for #work and <% tp.file.title %>.");
    const chips = document.querySelectorAll("[data-templater]");
    expect(chips).toHaveLength(2);
    expect(chips[0]).toHaveTextContent('<% tp.date.now("YYYY") %>');
    expect(chips[0]).toHaveAttribute("title", "A Templater command, for Obsidian: not run here");
    expect(screen.getByText("Created", { exact: false })).toHaveTextContent("for #work and");
  });
});
