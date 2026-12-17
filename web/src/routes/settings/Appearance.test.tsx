// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLanguage, i18n } from "../../i18n/i18n";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { applyScheme } from "../../theme/apply";
import { fakeApi, json, renderApp, user } from "../../test/app";

function api(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }, { name: "Diary", notes: 1 }]),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "Europe/Vienna" }),
    ...overrides,
  });
}

function mockSystem(dark: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: dark && q.includes("dark"), addEventListener() {}, removeEventListener() {} }));
}

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.scheme;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("Settings: Appearance", () => {
  it("follows the system by default, at night with Kumbu and by day with Catppuccin Latte", async () => {
    mockSystem(true);
    api();
    renderApp("/settings/general/appearance");
    const theme = await screen.findByRole("region", { name: "Theme" });
    expect(theme).toHaveTextContent("Applies at once. Kept on this device only.");
    const mode = within(theme).getByRole("radiogroup", { name: "Mode" });
    expect(within(mode).getAllByRole("radio").map((r) => r.closest("label")!.textContent)).toEqual(["Follow system", "Dark", "Light"]);
    expect(within(mode).getByRole("radio", { name: "Follow system" })).toBeChecked();

    const slots = within(theme).getByRole("radiogroup", { name: "Which theme to choose" });
    const night = within(slots).getByRole("radio", { name: /^At night/ });
    expect(night).toBeChecked();
    expect(night.closest("label")).toHaveTextContent("Kumbu");
    expect(within(slots).getByRole("radio", { name: /^By day/ }).closest("label")).toHaveTextContent("Catppuccin Latte");
    expect(within(slots).getByTestId("swatch-kumbu")).toBeInTheDocument();
    expect(within(slots).getByTestId("swatch-catppuccin-latte")).toBeInTheDocument();
  });

  it("chooses the night's and the day's theme in the grid, applied at once", async () => {
    mockSystem(true);
    api();
    renderApp("/settings/general/appearance");
    let grid = await screen.findByRole("radiogroup", { name: "Theme at night" });
    expect(within(grid).getByRole("radio", { name: "Kumbu" })).toBeChecked();
    expect(within(grid).queryByRole("radio", { name: "Catppuccin Latte" })).not.toBeInTheDocument();
    expect(within(grid).getByTestId("preview-nord")).toBeInTheDocument();

    await userEvent.click(within(grid).getByRole("radio", { name: "Nord" }));
    expect(document.documentElement.dataset.scheme).toBe("nord");
    expect(screen.getByRole("radio", { name: /^At night/ }).closest("label")).toHaveTextContent("Nord");

    await userEvent.click(screen.getByRole("radio", { name: /^By day/ }));
    grid = screen.getByRole("radiogroup", { name: "Theme by day" });
    expect(within(grid).queryByRole("radio", { name: "Nord" })).not.toBeInTheDocument();
    expect(within(grid).getByRole("radio", { name: "Catppuccin Latte" })).toBeChecked();
    await userEvent.click(within(grid).getByRole("radio", { name: "Gruvbox Light" }));
    // The system is dark: the night's theme stays on screen.
    expect(document.documentElement.dataset.scheme).toBe("nord");
    expect(JSON.parse(localStorage.getItem("kumbu.theme")!)).toEqual({ mode: "system", night: "nord", day: "gruvbox-light" });
  });

  it("shows only the matching themes in Dark and Light, without the slots", async () => {
    mockSystem(true);
    api();
    renderApp("/settings/general/appearance");
    const mode = await screen.findByRole("radiogroup", { name: "Mode" });

    await userEvent.click(within(mode).getByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.scheme).toBe("catppuccin-latte");
    expect(screen.queryByRole("radiogroup", { name: "Which theme to choose" })).not.toBeInTheDocument();
    let grid = screen.getByRole("radiogroup", { name: "Light themes" });
    expect(within(grid).getByRole("radio", { name: "Tokyo Night Day" })).toBeInTheDocument();
    expect(within(grid).getByRole("radio", { name: "Rosé Pine Dawn" })).toBeInTheDocument();
    expect(within(grid).queryByRole("radio", { name: "Tokyo Night" })).not.toBeInTheDocument();

    await userEvent.click(within(mode).getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.dataset.scheme).toBe("kumbu");
    grid = screen.getByRole("radiogroup", { name: "Dark themes" });
    expect(within(grid).getByRole("radio", { name: "Tokyo Night" })).toBeInTheDocument();
    expect(within(grid).queryByRole("radio", { name: "Tokyo Night Day" })).not.toBeInTheDocument();
    await userEvent.click(within(grid).getByRole("radio", { name: "Dracula" }));
    expect(document.documentElement.dataset.scheme).toBe("dracula");
    expect(JSON.parse(localStorage.getItem("kumbu.theme")!)).toEqual({ mode: "dark", night: "dracula", day: "catppuccin-latte" });

    await userEvent.click(within(mode).getByRole("radio", { name: "Follow system" }));
    expect(document.documentElement.dataset.scheme).toBe("dracula");
    expect(screen.getByRole("radio", { name: /^At night/ }).closest("label")).toHaveTextContent("Dracula");
  });

  it("shows a scheme chosen before 0.9.0 as chosen", async () => {
    mockSystem(false);
    localStorage.setItem("kumbu.scheme", "kumbu");
    api();
    renderApp("/settings/general/appearance");
    expect(await screen.findByRole("radio", { name: "Dark" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Kumbu" })).toBeChecked();
  });

  it("follows a scheme chosen elsewhere while it is open: the palette's", async () => {
    mockSystem(false);
    api();
    renderApp("/settings/general/appearance");
    expect(await screen.findByRole("radio", { name: "Follow system" })).toBeChecked();
    act(() => applyScheme("nord"));
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Nord" })).toBeChecked();
  });

  it("leaves installing to About", async () => {
    api();
    renderApp("/settings/general/appearance");
    await screen.findByRole("region", { name: "Theme" });
    expect(screen.queryByRole("region", { name: "Install as an app" })).not.toBeInTheDocument();
  });

  it("holds language, theme and text size only: changes made elsewhere are Editor's, downloads Account's", async () => {
    api();
    renderApp("/settings/general/appearance");
    await screen.findByRole("region", { name: "Theme" });
    expect(within(screen.getByRole("dialog", { name: "Settings" })).getAllByRole("region").map((r) => document.getElementById(r.getAttribute("aria-labelledby")!)?.textContent)).toEqual([
      "Language",
      "Theme",
      "Text size",
    ]);
  });
});

describe("Settings: Appearance › Language", () => {
  afterEach(async () => {
    await applyLanguage("system");
    await i18n.changeLanguage("en");
  });

  it("follows the browser by default and names its language, each language beside its flag", async () => {
    api();
    renderApp("/settings/general/appearance");
    const group = await screen.findByRole("radiogroup", { name: "Language of Kumbu²" });
    const radios = within(group).getAllByRole("radio");
    expect(within(group).getByRole("radio", { name: "Browser’s language (English)" })).toBeChecked();
    expect(radios.map((r) => r.closest("label")!.textContent)).toEqual(["Browser’s language (English)", "English", "Deutsch", "Français", "Español", "Italiano", "Українська", "Български", "日本語", "Português (Brasil)", "한국어", "中文（台灣）", "Kiswahili"]);
    // A flag for every language, served by Kumbu² itself (or inlined), the local ones for Portuguese and Chinese; none for the browser’s choice.
    const shown = radios.map((r) => r.closest("label")!.querySelector("img")?.getAttribute("src") ?? null);
    expect(shown[0]).toBeNull();
    expect(shown.slice(1).every((src) => src !== null && !/^https?:/.test(src))).toBe(true);
    expect(new Set(shown.slice(1)).size).toBe(12);
    expect(shown[9]).toMatch(/flag-icons-br|br\.svg/);
    expect(shown[11]).toMatch(/flag-icons-tw|tw\.svg/);
  });

  it("speaks German at once when chosen, and keeps the choice", async () => {
    api();
    renderApp("/settings/general/appearance");
    await userEvent.click(within(await screen.findByRole("radiogroup", { name: "Language of Kumbu²" })).getByRole("radio", { name: "Deutsch" }));
    expect(await screen.findByRole("region", { name: "Design" })).toHaveTextContent("Gilt sofort. Nur auf diesem Gerät gespeichert.");
    expect(localStorage.getItem("kumbu.language")).toBe("de");
    expect(document.documentElement.lang).toBe("de");
    expect(screen.getByRole("radio", { name: "Deutsch" })).toBeChecked();
  });
});

describe("Settings: Appearance › Text size", () => {
  afterEach(() => document.documentElement.removeAttribute("style"));

  it("starts at 100 % and 16 px, the reset not yet needed", async () => {
    api();
    renderApp("/settings/general/appearance");
    const size = await screen.findByRole("region", { name: "Text size" });
    expect(within(size).getByRole("slider", { name: "Interface" })).toHaveAttribute("aria-valuetext", "100 %");
    expect(within(size).getByRole("slider", { name: "Read mode" })).toHaveAttribute("aria-valuetext", "16 px");
    expect(within(size).getByRole("slider", { name: "Write mode" })).toHaveAttribute("aria-valuetext", "16 px");
    expect(within(size).getByRole("button", { name: "Back to the defaults" })).toBeDisabled();
  });

  it("applies a change at once, keeps it on the device, and goes back to the defaults", async () => {
    api();
    renderApp("/settings/general/appearance");
    const size = await screen.findByRole("region", { name: "Text size" });
    fireEvent.change(within(size).getByRole("slider", { name: "Interface" }), { target: { value: "4" } });
    fireEvent.change(within(size).getByRole("slider", { name: "Read mode" }), { target: { value: "20" } });
    fireEvent.change(within(size).getByRole("slider", { name: "Write mode" }), { target: { value: "14" } });
    expect(within(size).getByRole("slider", { name: "Interface" })).toHaveAttribute("aria-valuetext", "125 %");
    const style = document.documentElement.style;
    expect([style.getPropertyValue("--ui-zoom"), style.getPropertyValue("--reader-size"), style.getPropertyValue("--write-size")]).toEqual(["1.25", "1.25rem", "0.875rem"]);
    expect(JSON.parse(localStorage.getItem("kumbu.textSize")!)).toEqual({ zoom: 1.25, reader: 20, write: 14 });

    await userEvent.click(within(size).getByRole("button", { name: "Back to the defaults" }));
    expect(style.getPropertyValue("--ui-zoom")).toBe("1");
    expect(within(size).getByRole("slider", { name: "Read mode" })).toHaveAttribute("aria-valuetext", "16 px");
  });
});
