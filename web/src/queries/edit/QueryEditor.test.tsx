// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunRequest, Runner } from "../contract";
import { RunnerContext } from "../fakeRunner";
import { projects, viewRun } from "../testFixtures";
import { fakeVaultProperties, property } from "./fakeVaultProperties";
import QueryEditorDialog, { PREVIEW_MS } from "./QueryEditor";
import { VaultPropertiesContext } from "./vaultProperties";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const Q = "/Work/Queries/Open.md";
const NOTE = `---
type: query
---
Open projects.

\`\`\`base
filters:
  and:
    - file.ext == "md"
    - status == "active" # by hand
    - formula.daysLeft > -30
views:
  - type: table
    name: Open
\`\`\`
`;

function show(content = NOTE) {
  const requests: RunRequest[] = [];
  const runner: Runner = (request) => {
    requests.push(request);
    const run = { ...viewRun(projects), view: "Open", views: ["Open"] };
    return { result: Promise.resolve({ run }), stop: () => {} };
  };
  const { port } = fakeVaultProperties({
    Work: [property({ name: "status", declared: "text", notes: 34 }), property({ name: "due", declared: "date", notes: 30 }), property({ name: "done", declared: "checkbox", notes: 12 })],
  });
  const onSave = vi.fn(async (_next: string) => null as string | null);
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      <VaultPropertiesContext.Provider value={port}>
        <RunnerContext.Provider value={runner}>
          <QueryEditorDialog path={Q} content={content} block={0} onSave={onSave} onClose={onClose} />
        </RunnerContext.Provider>
      </VaultPropertiesContext.Provider>
    </MemoryRouter>,
  );
  return { requests, onSave, onClose };
}

const yamlTab = async (u: ReturnType<typeof userEvent.setup>) => {
  await u.click(screen.getByRole("tab", { name: "YAML" }));
  return screen.getByRole("tabpanel").textContent ?? "";
};

describe("Edit query", () => {
  it("shows the filters as sentences, the defaults as switches, and what it can't read as an expression (C1, C2, C5)", () => {
    show();
    expect(screen.getByRole("dialog", { name: "Edit query" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Notes only" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Include archive" })).toBeChecked();
    expect(screen.getByRole("combobox", { name: "Match" })).toHaveValue("and");
    expect(screen.getByRole("combobox", { name: "Property of condition 1" })).toHaveValue("status");
    expect(screen.getByRole("combobox", { name: "Operator of condition 1" })).toHaveValue("is");
    expect(screen.getByRole("textbox", { name: "Value of condition 1" })).toHaveValue("active");
    expect(within(screen.getByRole("list", { name: "Conditions" })).getByText("Expression · Edit in Write")).toBeInTheDocument();
    expect(screen.getByText("formula.daysLeft > -30")).toBeInTheDocument();
  });

  it("offers the operators of the property's type (C3)", async () => {
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole("button", { name: "Add condition" }));
    const property = screen.getByRole("combobox", { name: "Property of condition 3" });
    await u.clear(property);
    await u.type(property, "done");
    const ops = within(screen.getByRole("combobox", { name: "Operator of condition 3" })).getAllByRole("option").map((o) => o.textContent);
    expect(ops).toEqual(["is checked", "is not checked"]);
  });

  it("the YAML tab shows what Save writes, only the new filter added; Save writes it", async () => {
    const u = userEvent.setup();
    const { onSave, onClose } = show();
    await u.click(screen.getByRole("button", { name: "Add condition" }));
    const property = screen.getByRole("combobox", { name: "Property of condition 3" });
    await u.clear(property);
    await u.type(property, "done");
    await u.selectOptions(screen.getByRole("combobox", { name: "Operator of condition 3" }), "is not checked");
    const written = NOTE.replace("    - formula.daysLeft > -30\n", "    - formula.daysLeft > -30\n    - done != true\n");
    expect(await yamlTab(u)).toContain("- done != true");
    await u.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith(written);
    expect(onClose).toHaveBeenCalled();
  });

  it("ask when run creates the parameter and a Try with field, which the preview runs with (C4)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { requests, onSave } = show();
    await u.click(screen.getByRole("button", { name: "Add condition" }));
    const property = screen.getByRole("combobox", { name: "Property of condition 3" });
    await u.clear(property);
    await u.type(property, "due");
    expect(screen.getByRole("combobox", { name: "Operator of condition 3" })).toHaveValue("is in month");
    await u.selectOptions(screen.getByRole("combobox", { name: "Value of condition 3 from" }), "ask");
    expect(screen.getByText("asks for month")).toBeInTheDocument();
    await u.type(screen.getByRole("textbox", { name: "month" }), "12");
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_MS));
    const last = requests.at(-1)!;
    expect(last).toMatchObject({ path: Q, block: 0, args: { month: "12" } });
    expect(last.source).toContain("    - due.month == this.month\n");
    expect(last.source).toContain("params:\n  month:\n    type: number\n    min: 1\n    max: 12\n");
    await u.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave.mock.calls[0]![0]).toBe(last.source);
  });

  it("leaves a condition still missing its value out of what it writes", async () => {
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole("button", { name: "Add condition" }));
    expect(await yamlTab(u)).toBe(NOTE.slice(NOTE.indexOf("filters:"), NOTE.indexOf("```\n", NOTE.indexOf("filters:")) - 1));
  });

  it("removing a condition removes only its filter, and focus goes to Add condition", async () => {
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole("button", { name: "Remove condition 1" }));
    expect(screen.getByRole("button", { name: "Add condition" })).toHaveFocus();
    expect(await yamlTab(u)).not.toContain("status");
  });

  it("asks before throwing changes away", async () => {
    const u = userEvent.setup();
    const { onClose } = show();
    await u.click(screen.getByRole("switch", { name: "Include archive" }));
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog", { name: "Discard your changes to this query?" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Save without a change only closes", async () => {
    const u = userEvent.setup();
    const { onSave, onClose } = show();
    await u.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("says why it can't show filters it can't read, and still previews", () => {
    show(NOTE.replace('filters:\n  and:\n    - file.ext == "md"\n    - status == "active" # by hand\n    - formula.daysLeft > -30\n', "filters:\n  not:\n    - done\n"));
    expect(screen.getByText("The filters are a not group; edit them in Write.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Result" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("Edit query: columns, order and limit", () => {
  const VIEWS = NOTE.replace("    name: Open\n", "    name: Open\n    order:\n      - file.name\n      - status\n    limit: 10 # for now\n");

  it("moves a column, keeping focus on the button that moved it", async () => {
    const u = userEvent.setup();
    show(NOTE.replace("    name: Open\n", "    name: Open\n    order:\n      - file.name\n      - status\n      - due\n"));
    await u.click(screen.getByRole("button", { name: "Move due up" }));
    expect(within(screen.getByRole("list", { name: "Columns" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["file.name", "due", "status"]);
    expect(screen.getByRole("button", { name: "Move due up" })).toHaveFocus();
    expect(await yamlTab(u)).toContain("order:\n      - file.name\n      - due\n      - status");
  });

  it("moves the focus to the other arrow when a column reaches the end, where its own one turns off", async () => {
    const u = userEvent.setup();
    show(VIEWS);
    await u.click(screen.getByRole("button", { name: "Move status up" }));
    expect(within(screen.getByRole("list", { name: "Columns" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["status", "file.name"]);
    expect(screen.getByRole("button", { name: "Move status up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move status down" })).toHaveFocus();
    await u.click(screen.getByRole("button", { name: "Move status down" }));
    expect(screen.getByRole("button", { name: "Move status up" })).toHaveFocus();
  });

  it("adds a column from the vault's properties", async () => {
    const u = userEvent.setup();
    show(VIEWS);
    await u.type(screen.getByRole("combobox", { name: "Column to add" }), "due{Enter}");
    expect(await yamlTab(u)).toContain("      - status\n      - due\n");
  });

  it("sorts in words by the column's type (C3) and writes the sort", async () => {
    const u = userEvent.setup();
    show(VIEWS);
    await u.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "due");
    const direction = screen.getByRole("combobox", { name: "Sort direction" });
    expect(within(direction).getAllByRole("option").map((o) => o.textContent)).toEqual(["earliest first", "latest first"]);
    await u.selectOptions(direction, "DESC");
    expect(await yamlTab(u)).toContain("sort:\n      - property: due\n        direction: DESC");
  });

  it("changes the limit, and only the limit", async () => {
    const u = userEvent.setup();
    const { onSave } = show(VIEWS);
    const limit = screen.getByRole("textbox", { name: "Show at most" });
    await u.clear(limit);
    await u.type(limit, "25");
    await u.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith(VIEWS.replace("limit: 10 # for now", "limit: 25 # for now"));
  });
});
