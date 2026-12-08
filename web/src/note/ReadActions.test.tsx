// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import MarkdownView from "./MarkdownView";
import { ReadActionsContext, type ReadActions } from "./ReadActions";

const note = ["### Die Welt", "", "bla", "", "#### Sterne", "", "stars", "", "| A | B |", "| - | - |", "| 1 | 2 |"].join("\n");

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function show(actions: ReadActions | null) {
  const view = <MarkdownView source={note} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} path="/Work/Plan.md" />;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{actions ? <ReadActionsContext.Provider value={actions}>{view}</ReadActionsContext.Provider> : view}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Read mode's copy and edit buttons", () => {
  it("copies a heading's section with its subsections, and says so at the button", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    show({ content: note, noteLink: () => "[[Plan]]" });
    await user.click(screen.getByRole("button", { name: "Copy section ‘Die Welt’" }));
    expect(writeText).toHaveBeenCalledWith(note.split("\n").slice(0, 7).join("\n").concat("\n\n| A | B |\n| - | - |\n| 1 | 2 |"));
    expect(await screen.findAllByText("Copied")).toHaveLength(1);
  });

  it("copies a link to the heading", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    show({ content: note, noteLink: () => "[[Plan]]" });
    await user.click(screen.getByRole("button", { name: "Copy link to ‘Sterne’" }));
    expect(writeText).toHaveBeenCalledWith("[[Plan#Sterne]]");
  });

  it("keeps a heading's name its own text, and reaches the buttons by Tab", async () => {
    const user = userEvent.setup();
    show({ content: note, noteLink: () => "[[Plan]]" });
    expect(screen.getByRole("heading", { name: "Sterne" })).toBeInTheDocument();
    // The fold caret first, at the heading's left (W7), then its copy buttons.
    await user.tab();
    expect(screen.getByRole("button", { name: "Fold section ‘Die Welt’" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Copy section ‘Die Welt’" })).toHaveFocus();
  });

  it("copies a table as CSV, and opens its editor at the table where the note may be written", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const onEdit = vi.fn();
    show({ content: note, noteLink: () => "[[Plan]]", onEdit });
    await user.click(screen.getByRole("button", { name: "Copy table" }));
    localStorage.setItem("kumbu.csvDelimiter", ",");
    await user.click(screen.getByRole("menuitem", { name: "Copy as CSV" }));
    expect(writeText).toHaveBeenCalledWith("A,B\r\n1,2");
    await user.click(screen.getByRole("button", { name: "Edit table" }));
    expect(onEdit).toHaveBeenCalledWith(note.indexOf("| A"), expect.any(Number));
    localStorage.removeItem("kumbu.csvDelimiter");
  });

  it("offers no Edit where the note can't be written", () => {
    show({ content: note, noteLink: () => "[[Plan]]" });
    expect(screen.getByRole("button", { name: "Copy table" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit table" })).toBeNull();
  });

  it("shows no buttons outside the note shown", () => {
    show(null);
    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
  });

  it("goes back from the check to the copy icon after a moment", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    show({ content: note, noteLink: () => "[[Plan]]" });
    await user.click(screen.getByRole("button", { name: "Copy section ‘Sterne’" }));
    expect(screen.getByText("Copied")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1_600));
    expect(screen.queryByText("Copied")).toBeNull();
  });
});
