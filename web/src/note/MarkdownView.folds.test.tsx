// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePrinting } from "../print/printing";
import MarkdownView from "./MarkdownView";
import { ReadActionsContext } from "./ReadActions";
import { resetFolds } from "./sectionFolds";

const note = ["# Plan", "", "intro", "", "## Goals", "", "goal text", "", "### Detail", "", "detail text", "", "## Notes", "", "notes text"].join("\n");

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetFolds();
  usePrinting.setState({ printing: false });
});

function show(actions = true) {
  const view = <MarkdownView source={note} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} path="/Work/Plan.md" />;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{actions ? <ReadActionsContext.Provider value={{ content: note, noteLink: () => "[[Plan]]" }}>{view}</ReadActionsContext.Provider> : view}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Folding sections in Read mode (W7)", () => {
  it("folds a heading's section up to the next heading of its level, and opens it again", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Fold section ‘Goals’" }));
    expect(screen.getByText("goal text")).not.toBeVisible();
    expect(screen.getByText("detail text")).not.toBeVisible();
    expect(screen.getByText("notes text")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Goals" })).toBeVisible();
    const unfold = screen.getByRole("button", { name: "Unfold section ‘Goals’" });
    expect(unfold).toHaveAttribute("aria-expanded", "false");
    await user.click(unfold);
    expect(screen.getByText("goal text")).toBeVisible();
  });

  it("keeps a fold on this device, and a fold inside a folded section", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Fold section ‘Detail’" }));
    await user.click(screen.getByRole("button", { name: "Fold section ‘Goals’" }));
    cleanup();
    resetFolds();
    show();
    expect(screen.getByText("goal text")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Unfold section ‘Goals’" }));
    expect(screen.getByText("goal text")).toBeVisible();
    expect(screen.getByText("detail text")).not.toBeVisible();
  });

  it("prints every section", async () => {
    show();
    await userEvent.setup().click(screen.getByRole("button", { name: "Fold section ‘Goals’" }));
    act(() => usePrinting.setState({ printing: true }));
    expect(screen.getByText("goal text")).toBeVisible();
  });

  it("offers no fold where the view isn't the note shown", () => {
    show(false);
    expect(screen.queryByRole("button", { name: /Fold section/ })).toBeNull();
  });
});
