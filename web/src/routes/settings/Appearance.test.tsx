// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    renderApp("/settings/appearance");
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
    renderApp("/settings/appearance");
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
    renderApp("/settings/appearance");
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
    renderApp("/settings/appearance");
    expect(await screen.findByRole("radio", { name: "Dark" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Kumbu" })).toBeChecked();
  });

  it("follows a scheme chosen elsewhere while it is open: the palette's", async () => {
    mockSystem(false);
    api();
    renderApp("/settings/appearance");
    expect(await screen.findByRole("radio", { name: "Follow system" })).toBeChecked();
    act(() => applyScheme("nord"));
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Nord" })).toBeChecked();
  });

  it("leaves installing to About", async () => {
    api();
    renderApp("/settings/appearance");
    await screen.findByRole("region", { name: "Theme" });
    expect(screen.queryByRole("region", { name: "Install as an app" })).not.toBeInTheDocument();
  });

  it("refreshes Read mode by itself only once chosen, kept on this device", async () => {
    mockSystem(true);
    api();
    renderApp("/settings/appearance");
    const box = await within(await screen.findByRole("region", { name: "Changes made elsewhere" })).findByRole("checkbox", { name: "Refresh Read mode automatically" });
    expect(box).not.toBeChecked();

    await userEvent.click(box);
    expect(box).toBeChecked();
    expect({ ...localStorage }).toEqual({ "kumbu.autoRefresh": "on" });

    await userEvent.click(box);
    expect(localStorage.length).toBe(0);
  });

  it("asks for the password before downloads of several files go without it", async () => {
    const bodies: unknown[] = [];
    api({
      "PUT /api/account/preferences": async (r) => {
        const body = (await r.json()) as { askPasswordForDownloads: boolean; password?: string };
        bodies.push(body);
        if (body.password === "wrong") return json(400, { error: "The password is wrong." });
        return json(200, { askPasswordForDownloads: body.askPasswordForDownloads });
      },
    });
    renderApp("/settings/appearance");
    const downloads = await screen.findByRole("region", { name: "Downloads" });
    const box = within(downloads).getByRole("checkbox", { name: "Ask for my password when downloading several files" });
    await waitFor(() => expect(box).toBeChecked());

    await userEvent.click(box);
    let dialog = await screen.findByRole("alertdialog", { name: "Download several files without the password?" });
    // Nothing changes before the password is given.
    expect(box).toBeChecked();
    expect(bodies).toEqual([]);
    await userEvent.type(within(dialog).getByLabelText("Your password"), "wrong");
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
    expect(await within(dialog).findByText("The password is wrong.")).toBeInTheDocument();
    expect(box).toBeChecked();

    // Cancelled: it stays on.
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(box).toBeChecked();

    await userEvent.click(box);
    dialog = await screen.findByRole("alertdialog", { name: "Download several files without the password?" });
    expect(within(dialog).getByLabelText("Your password")).toHaveValue("");
    await userEvent.type(within(dialog).getByLabelText("Your password"), "secret");
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(box).not.toBeChecked());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(bodies.at(-1)).toEqual({ askPasswordForDownloads: false, password: "secret" });

    // Back on needs no password.
    await userEvent.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(bodies.at(-1)).toEqual({ askPasswordForDownloads: true });
  });
});
