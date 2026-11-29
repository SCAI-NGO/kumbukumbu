// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Properties } from "../../note/NoteView";
import { fakeVaultProperties, property } from "./fakeVaultProperties";
import { VaultPropertiesContext, type VaultPropertiesPort } from "./vaultProperties";

afterEach(cleanup);

const work = () =>
  fakeVaultProperties({
    Work: [
      property({ name: "due", declared: "date", misfits: { date: { count: 1, notes: [] } } }),
      property({ name: "budget", declared: "number", notes: 5 }),
      property({ name: "summary", declared: "text", semantic: { embedded: 3, total: 3 } }),
      property({ name: "tags", declared: null, notes: 40 }),
    ],
  });

function show(yaml: string, port: VaultPropertiesPort, onFix?: (key: string, value: string | number | boolean) => Promise<string | null>) {
  render(
    <MemoryRouter>
      <VaultPropertiesContext.Provider value={port}>
        <Properties yaml={yaml} changed={null} vault="Work" onFix={onFix} />
      </VaultPropertiesContext.Provider>
    </MemoryRouter>,
  );
}

describe("types in the properties box", () => {
  it("opens a property's type menu from its name, and gives focus back on Esc", async () => {
    show("due: 2026-12-01\nowner: Ada", work().port);
    const name = screen.getByRole("button", { name: "Type of due" });
    expect(name.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(name);
    expect(name.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("radiogroup", { name: "Type of due" })).toBeTruthy();
    await userEvent.tab();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(document.activeElement).toBe(name);
  });

  it("leaves the names the vault doesn't know, and the built-in lists, as text", () => {
    show("owner: Ada\ntags: [a]", work().port);
    expect(screen.queryByRole("button", { name: "Type of owner" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Type of tags" })).toBeNull();
  });

  it("changes a type through the port, for the whole vault", async () => {
    const { port, calls } = work();
    show("due: 2026-12-01", port);
    await userEvent.click(screen.getByRole("button", { name: "Type of due" }));
    await userEvent.click(screen.getByRole("radio", { name: "Text" }));
    await userEvent.click(screen.getByRole("button", { name: "Change type" }));
    expect(calls).toEqual([{ vault: "Work", name: "due", type: "text" }]);
    expect((await screen.findByRole("status")).textContent).toBe("due is now read as a text in this vault");
    expect((screen.getByRole("radio", { name: "Text" }) as HTMLInputElement).checked).toBe(true);
  });

  it("marks a value that doesn't fit, in words", () => {
    show("due: next spring", work().port);
    expect(screen.getByText(/Not a date\. The vault reads due as a date\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Read as/ })).toBeNull();
  });

  it("offers the quick fix only where it is unambiguous, and writes through onFix", async () => {
    const onFix = vi.fn(() => Promise.resolve(null));
    show('budget: "1e3"', work().port, onFix);
    await userEvent.click(screen.getByRole("button", { name: "Read as a number" }));
    expect(onFix).toHaveBeenCalledWith("budget", 1000);
  });

  it("says why a quick fix wasn't written", async () => {
    show('budget: "1e3"', work().port, () => Promise.resolve("The note changed elsewhere."));
    await userEvent.click(screen.getByRole("button", { name: "Read as a number" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The note changed elsewhere.");
  });

  it("badges a semantic value", () => {
    show("summary: Fixing the bike", work().port);
    expect(screen.getByText("meaning")).toBeTruthy();
  });

  it("looks as before without the vault's types", () => {
    show("due: next spring", fakeVaultProperties({}).port);
    expect(screen.queryByRole("button", { name: "Type of due" })).toBeNull();
    expect(screen.queryByText(/Not a date/)).toBeNull();
  });
});
