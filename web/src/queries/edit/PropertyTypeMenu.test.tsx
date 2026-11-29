// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { property } from "./fakeVaultProperties";
import PropertyTypeMenu from "./PropertyTypeMenu";

afterEach(cleanup);

const due = property({ name: "due", declared: "date", misfits: { date: { count: 1, notes: [] }, number: { count: 31, notes: [] } } });

function show(p = due, { refusal = null as string | null, onChange = vi.fn(() => Promise.resolve()), onClose = vi.fn() } = {}) {
  render(<PropertyTypeMenu property={p} refusal={refusal} onChange={onChange} onClose={onClose} />);
  return { onChange, onClose };
}

describe("PropertyTypeMenu", () => {
  it("shows the type, whom it applies to and its usage", () => {
    show();
    const group = screen.getByRole("radiogroup", { name: "Type of due" });
    expect(group).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Date" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Applies to all 31 notes with due in this vault")).toBeTruthy();
    expect(screen.getByText("31 notes · 1 doesn't fit")).toBeTruthy();
  });

  it("asks before it changes a type, and changes nothing on Cancel", async () => {
    const { onChange } = show();
    await userEvent.click(screen.getByRole("radio", { name: "Number" }));
    expect(screen.getByText("Read due as a number in all 31 notes?")).toBeTruthy();
    expect(screen.getByText("Values in notes stay as they are. 31 won't fit and will be marked.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onChange).not.toHaveBeenCalled();
    expect((screen.getByRole("radio", { name: "Date" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("button", { name: "Change type" })).toBeNull();
  });

  it("changes the type on confirmation and says so", async () => {
    const { onChange } = show();
    await userEvent.click(screen.getByRole("radio", { name: "Text" }));
    expect(screen.getByText("Values in notes stay as they are. All of them fit.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Change type" }));
    expect(onChange).toHaveBeenCalledWith("text");
    expect((await screen.findByRole("status")).textContent).toBe("due is now read as a text in this vault");
  });

  it("says why when the change fails", async () => {
    show(due, { onChange: vi.fn(() => Promise.reject(new Error("The server didn't answer."))) });
    await userEvent.click(screen.getByRole("radio", { name: "Text" }));
    await userEvent.click(screen.getByRole("button", { name: "Change type" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The server didn't answer.");
  });

  it("offers the guessed type of an undeclared property", async () => {
    const { onChange } = show(property({ name: "budget", notes: 5, guess: "number" }));
    expect(screen.getByText("Not set for this vault yet")).toBeTruthy();
    expect(screen.getByText("Not set · looks like a number")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Set as number" }));
    expect(screen.getByText("Read budget as a number in all 5 notes?")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Change type" }));
    expect(onChange).toHaveBeenCalledWith("number");
  });

  it("explains semantic text before it is chosen, and shows its progress", async () => {
    show(property({ name: "summary", declared: "text", semantic: { embedded: 118, total: 120 } }));
    expect((screen.getByRole("radio", { name: "Semantic text" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Searchable by meaning · 118 of 120 understood")).toBeTruthy();
    cleanup();
    show(property({ name: "note", declared: "text" }));
    await userEvent.click(screen.getByRole("radio", { name: "Semantic text" }));
    expect(screen.getByText(/^It stays text for Obsidian\./)).toBeTruthy();
  });

  it("works by keyboard, and Esc closes it", async () => {
    const { onChange, onClose } = show();
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Date" }));
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByText("Read due as a date & time in all 31 notes?")).toBeTruthy();
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change type" }));
    await userEvent.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith("datetime");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("shows a reader who may not change types what they are", () => {
    show(due, { refusal: "Only the vault's owner can change its types." });
    expect((screen.getByRole("radio", { name: "Number" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Only the vault's owner can change its types.")).toBeTruthy();
  });
});
