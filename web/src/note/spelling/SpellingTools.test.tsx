// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import SpellingTools, { type Spelling } from "./SpellingTools";

afterEach(cleanup);

const spelling = (over: Partial<Spelling> = {}): Spelling => ({ on: true, toggle: vi.fn(), languages: ["en", "de"], set: false, onLanguages: vi.fn(), ...over });

describe("the spell checking tools", () => {
  it("are a switch, off by default", async () => {
    const s = spelling({ on: false });
    render(<SpellingTools spelling={s} />);
    const button = screen.getByRole("button", { name: "Spell check" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: /Detected/ })).toBeNull();
    await userEvent.click(button);
    expect(s.toggle).toHaveBeenCalled();
  });

  it("show the languages found, each in its own name, and set them in the note", async () => {
    const s = spelling();
    render(<SpellingTools spelling={s} />);
    expect(screen.getByRole("button", { name: "Spell check" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Detected: English, Deutsch" }));
    expect(screen.getByRole("menuitemcheckbox", { name: "Detect among my languages" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("menuitemcheckbox", { name: "Deutsch" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "français" }));
    expect(s.onLanguages).toHaveBeenCalledWith(["en", "de", "fr"]);
  });

  it("say when the note names its languages, and take one away or go back to detecting", async () => {
    const s = spelling({ set: true });
    render(<SpellingTools spelling={s} />);
    await userEvent.click(screen.getByRole("button", { name: "Languages: English, Deutsch" }));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "English" }));
    expect(s.onLanguages).toHaveBeenLastCalledWith(["de"]);
    await userEvent.click(screen.getByRole("button", { name: "Languages: English, Deutsch" }));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Detect among my languages" }));
    expect(s.onLanguages).toHaveBeenLastCalledWith(null);
  });

  it("keep the last language", async () => {
    render(<SpellingTools spelling={spelling({ set: true, languages: ["de"] })} />);
    await userEvent.click(screen.getByRole("button", { name: "Languages: Deutsch" }));
    expect(screen.getByRole("menuitemcheckbox", { name: "Deutsch" })).toBeDisabled();
  });
});
