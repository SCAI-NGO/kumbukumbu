// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { i18n } from "../i18n/i18n";
import { fakeApi, json, renderApp, user } from "../test/app";
import { keysOf, shortcuts } from "./registry";

function api() {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 1, embeddings: "internal" }]),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "a.md", path: "/Work/a.md", size: 1 }] } }),
    "GET /api/notes/*": () => json(200, { path: "/Work/a.md", content: "Text.", version: "v1", lastWriter: "Bob", lastWriteAt: new Date().toISOString() }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/embeddings": () => json(200, []),
  });
}

const platform = (name: string) => vi.spyOn(navigator, "platform", "get").mockReturnValue(name);

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const window = () => screen.findByRole("dialog", { name: "Keyboard shortcuts" });

describe("the list of shortcuts", () => {
  it("uses no key that needs AltGr, or Shift, on a common Western layout", () => {
    // ` \ ; [ ] / and the like: AltGr on German, Shift or a dead key on French, Spanish, Italian or Nordic.
    for (const s of shortcuts) for (const k of s.keys) expect(k, s.id).not.toMatch(/^[`\\;'\[\]\/=,-]$/);
  });

  it("names each shortcut once", () => {
    const ids = shortcuts.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("writes Ctrl, and ⌘ on a Mac where the app takes Cmd", () => {
    platform("Linux x86_64");
    expect(keysOf("palette")).toEqual(["Ctrl", "P"]);
    expect(keysOf("console")).toEqual(["Ctrl", "J"]);
    platform("MacIntel");
    expect(keysOf("palette")).toEqual(["⌘", "P"]);
    expect(keysOf("console")).toEqual(["⌘", "J"]);
    // Ctrl on a Mac too, where ⌘ is the browser's.
    expect(keysOf("pane")).toEqual(["Ctrl", "Alt", "← / →"]);
  });
});

describe("the find shortcuts", () => {
  it("writes replace as Ctrl+H, and Option+Cmd+F on a Mac", () => {
    platform("Linux x86_64");
    expect(keysOf("replace")).toEqual(["Ctrl", "H"]);
    expect(keysOf("find")).toEqual(["Ctrl", "F"]);
    expect(keysOf("find-vault")).toEqual(["Ctrl", "Shift", "F"]);
    platform("MacIntel");
    expect(keysOf("replace")).toEqual(["⌥", "⌘", "F"]);
    expect(keysOf("find")).toEqual(["⌘", "F"]);
    expect(keysOf("find-previous")).toEqual(["Shift", "Enter / F3"]);
  });
});

describe("the shortcuts window", () => {
  it("lists every shortcut by group, with its keys", async () => {
    platform("Linux x86_64");
    api();
    renderApp("/shortcuts");
    const dialog = await window();
    const groups = within(dialog).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(groups).toEqual([...new Set(shortcuts.map((s) => i18n.t(`shortcuts.groups.${s.group}`)))]);
    expect(within(dialog).getAllByRole("row")).toHaveLength(shortcuts.length);
    const palette = within(dialog).getByRole("row", { name: /Open the command palette/ });
    expect(within(palette).getAllByText(/./, { selector: "kbd" }).map((k) => k.textContent)).toEqual(["Ctrl", "P"]);
  });

  it("opens with ? over the notes, and closes on Escape", async () => {
    api();
    const router = renderApp("/notes/Work/a.md");
    await screen.findByText("Text.");
    await userEvent.keyboard("?");
    await window();
    expect(router.state.location.pathname).toBe("/shortcuts");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe("/notes/Work/a.md");
  });

  it("leaves ? to a field being typed in", async () => {
    api();
    const router = renderApp("/notes/Work/a.md");
    await screen.findByText("Text.");
    // The docked tree's field, outside any dialog.
    await userEvent.click(await screen.findByRole("button", { name: "Find in this vault" }));
    const field = await screen.findByRole("searchbox", { name: "Find by name" });
    await userEvent.type(field, "why?");
    expect(field).toHaveValue("why?");
    expect(router.state.location.pathname).toBe("/notes/Work/a.md");
  });
});
