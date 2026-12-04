// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { fakeVaultProperties, property } from "./fakeVaultProperties";
import PropertiesOverview from "./PropertiesOverview";
import { VaultPropertiesContext, type VaultProperty } from "./vaultProperties";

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

function show(refusal: string | null = null, properties: VaultProperty[] = [due, hours, tags]) {
  const fake = fakeVaultProperties({ Work: properties }, { refusal });
  render(
    <MemoryRouter>
      <VaultPropertiesContext.Provider value={fake.port}>
        <PropertiesOverview vault="Work" />
      </VaultPropertiesContext.Provider>
    </MemoryRouter>,
  );
  return fake;
}

describe("the vault page's Properties (spec 5.8, T6; UX package spec §11.4)", () => {
  it("is a table: Property in mono, Found, Notes, Read as, and Don't fit where any doesn't", () => {
    show();
    const table = screen.getByRole("table", { name: "Properties of Work · 3" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Property", "Found", "Notes", "Read as", "Don't fit"]);
    const row = within(table).getByRole("row", { name: /^due/ });
    expect(within(row).getByRole("rowheader")).toHaveClass("font-mono");
    expect(row).toHaveTextContent("date ×30, text ×1");
    expect(row).toHaveTextContent("31");
    expect(within(row).getByRole("combobox", { name: "Read due as" })).toHaveDisplayValue("Date");
    expect(within(table).getByRole("row", { name: /^tags/ })).toHaveTextContent("List, always");
  });

  it("leaves out Don't fit while every value fits", () => {
    show(null, [hours, tags]);
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Property", "Found", "Notes", "Read as"]);
  });

  it("shows the detection while no type is set: Auto · number, then the types", () => {
    show();
    const select = screen.getByRole("combobox", { name: "Read hours as" });
    expect(select).toHaveDisplayValue("Auto · number");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Auto · number", "Text", "Semantic text", "List", "Number", "Checkbox", "Date", "Date & time"]);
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

  it("changes a type only after the confirmation that says what fits (T2)", async () => {
    const u = userEvent.setup();
    const { calls } = show();
    await u.selectOptions(screen.getByRole("combobox", { name: "Read hours as" }), "Number");
    expect(calls).toEqual([]);
    const confirm = screen.getByRole("group", { name: "Read hours as a number in all 4 notes?" });
    expect(confirm).toHaveTextContent("Values in notes stay as they are. All of them fit.");
    await u.click(within(confirm).getByRole("button", { name: "Change type" }));
    expect(calls).toEqual([{ vault: "Work", name: "hours", type: "number" }]);
    expect(await screen.findByRole("status")).toHaveTextContent("hours is now read as a number in this vault");
  });

  it("Cancel keeps the type as it was", async () => {
    const u = userEvent.setup();
    const { calls } = show();
    const select = screen.getByRole("combobox", { name: "Read due as" });
    await u.selectOptions(select, "Text");
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    expect(select).toHaveDisplayValue("Date");
    expect(calls).toEqual([]);
  });

  it("searches the properties by name", async () => {
    const u = userEvent.setup();
    show();
    await u.type(screen.getByRole("searchbox", { name: "Search properties" }), "ho");
    expect(screen.getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["hours"]);
    await u.type(screen.getByRole("searchbox", { name: "Search properties" }), "zz");
    expect(screen.getByText("No properties match “hozz”.")).toBeInTheDocument();
  });

  it("shows the reason where types can't be changed, the selects off", () => {
    show("Types are read from the vault's .obsidian/types.json; changing one here comes in a later step.");
    expect(screen.getByText(/changing one here comes in a later step/)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Read due as" })).toBeDisabled();
  });
});
