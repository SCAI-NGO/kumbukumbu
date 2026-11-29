// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { fakeVaultProperties, property } from "./fakeVaultProperties";
import PropertiesOverview from "./PropertiesOverview";
import { VaultPropertiesContext } from "./vaultProperties";

afterEach(cleanup);

const due = property({
  name: "due",
  declared: "date",
  notes: 31,
  kinds: { text: 1, date: 30 },
  misfits: { date: { count: 1, notes: [{ path: "/Projects/Bike tune-up.md", value: "next spring" }] } },
});
const hours = property({ name: "hours", notes: 4, kinds: { number: 4 }, guess: "number" });
const tags = property({ name: "tags", declared: "multitext", notes: 50, kinds: { list: 50 } });

function show(refusal: string | null = null) {
  const fake = fakeVaultProperties({ Work: [due, hours, tags] }, { refusal });
  render(
    <MemoryRouter>
      <VaultPropertiesContext.Provider value={fake.port}>
        <PropertiesOverview vault="Work" />
      </VaultPropertiesContext.Provider>
    </MemoryRouter>,
  );
  return fake;
}

describe("Settings › Vaults › Properties (T6)", () => {
  it("lists every property with its type, the values found, notes and what doesn't fit", () => {
    show();
    const table = screen.getByRole("table", { name: "Properties of Work · 3" });
    const row = within(table).getByRole("row", { name: /^due/ });
    expect(within(row).getByRole("button", { name: "Type of due: date" })).toBeInTheDocument();
    expect(row).toHaveTextContent("date ×30, text ×1");
    expect(row).toHaveTextContent("31");
    expect(within(table).getByRole("button", { name: "Type of hours: not set, looks like number" })).toHaveTextContent("Not set · looks like number");
    expect(within(table).getByRole("row", { name: /^tags/ })).toHaveTextContent("List, always");
  });

  it("expands the values that don't fit to their notes (T1)", async () => {
    const u = userEvent.setup();
    show();
    const toggle = screen.getByRole("button", { name: "⚠ 1 doesn't fit" });
    await u.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("list", { name: "Values of due that don't fit" });
    expect(within(list).getByRole("link", { name: "Bike tune-up" })).toBeInTheDocument();
    expect(list).toHaveTextContent("('next spring')");
  });

  it("changes a type through the same confirmation", async () => {
    const u = userEvent.setup();
    const { calls } = show();
    await u.click(screen.getByRole("button", { name: "Type of hours: not set, looks like number" }));
    await u.click(screen.getByRole("button", { name: "Set as number" }));
    await u.click(screen.getByRole("button", { name: "Change type" }));
    expect(calls).toEqual([{ vault: "Work", name: "hours", type: "number" }]);
  });

  it("shows the reason where types can't be changed", async () => {
    const u = userEvent.setup();
    show("Types are read from the vault's .obsidian/types.json; changing one here comes in a later step.");
    await u.click(screen.getByRole("button", { name: "Type of due: date" }));
    expect(screen.getByText(/changing one here comes in a later step/)).toBeInTheDocument();
  });
});
