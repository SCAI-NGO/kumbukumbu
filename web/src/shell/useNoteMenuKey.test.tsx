// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { source as sourceOf } from "../test/source";

beforeEach(() => {
  vi.stubGlobal("innerHeight", 800);
  vi.stubGlobal("innerWidth", 1000);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const view = (path: string, content: string) => ({ path, content, version: "v1", lastWriter: "ada", lastWriteAt: "2026-11-18T09:00:00Z" });

function server() {
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 1, embeddings: "internal" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10 }] } }),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
    "GET /api/notes/Work/inbox.md": () => json(200, view("/Work/inbox.md", "# inbox\n\nSome text here.")),
    "PUT /api/notes/Work/inbox.md": async (r) => json(200, view("/Work/inbox.md", ((await r.json()) as { content: string }).content)),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/vaults/Work/publications": () => json(200, { publications: [], unpublishable: [] }),
  });
}

const palette = () => screen.queryByRole("dialog", { name: "Favourites and commands" });
/** The breadcrumb in the palette's field: where it stands. */
const crumbs = () => within(screen.getByRole("navigation", { name: "Palette level" })).getAllByRole("button").map((b) => b.textContent);
const shiftF10 = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "F10", code: "F10", shiftKey: true });

async function readNote() {
  server();
  renderApp("/notes/Work/inbox.md");
  await screen.findByRole("heading", { name: "inbox" });
  await screen.findByRole("button", { name: "Note actions" });
}

async function writeNote() {
  await readNote();
  const write = screen.getByRole("button", { name: "Write" });
  await waitFor(() => expect(write).toBeEnabled());
  await userEvent.click(write);
  return sourceOf(await screen.findByRole("textbox", { name: "Markdown source" }));
}

describe("the note's menu from the keyboard (UX package spec §9.2)", () => {
  it("shift_f10_opens_the_palette_at_the_note_level", async () => {
    await readNote();
    expect(shiftF10()).toBe(false);
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    expect(crumbs()).toEqual(["Kumbu²", "Work", "inbox"]);
    expect(within(palette()!).getByRole("group", { name: "View" })).toBeInTheDocument();
    expect(within(palette()!).getByRole("option", { name: "Find in note, inbox" })).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  it("context_menu_key_too", async () => {
    await readNote();
    expect(fireEvent.keyDown(document.body, { key: "ContextMenu", code: "ContextMenu" })).toBe(false);
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    expect(crumbs()).toEqual(["Kumbu²", "Work", "inbox"]);
  });

  it("backspace_on_the_empty_field_climbs_to_the_vault_then_the_top", async () => {
    await readNote();
    shiftF10();
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    await userEvent.keyboard("{Backspace}");
    expect(crumbs()).toEqual(["Kumbu²", "Work"]);
    expect(within(palette()!).getByRole("group", { name: "Notes in Work" })).toBeInTheDocument();
    await userEvent.keyboard("{Backspace}");
    expect(crumbs()).toEqual(["Kumbu²"]);
    // Ctrl+P after it opens at the top again.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(palette()).not.toBeInTheDocument());
    fireEvent.keyDown(document.body, { key: "p", code: "KeyP", ctrlKey: true });
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    expect(crumbs()).toEqual(["Kumbu²"]);
  });

  it("tab_goes_down_to_the_first_row_with_a_level_when_the_highlighted_one_has_none", async () => {
    await readNote();
    shiftF10();
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    await userEvent.keyboard("{Backspace}");
    expect(crumbs()).toEqual(["Kumbu²", "Work"]);
    // Board is highlighted, the first of Open; the note below it is the one row with a level (found in 0.9.0-pre.1).
    expect(within(palette()!).getByRole("option", { selected: true })).toHaveAccessibleName("Board, Work");
    await userEvent.keyboard("{Tab}");
    expect(crumbs()).toEqual(["Kumbu²", "Work", "inbox"]);
    expect(within(palette()!).getByRole("group", { name: "View" })).toBeInTheDocument();
    // At the note's level no row has one: Tab stays.
    await userEvent.keyboard("{Tab}");
    expect(crumbs()).toEqual(["Kumbu²", "Work", "inbox"]);
    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  it("esc_returns_focus_to_the_editor_at_the_same_caret", async () => {
    const source = await writeNote();
    source.setSelectionRange(5, 5);
    shiftF10();
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    expect(source.el).not.toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(palette()).not.toBeInTheDocument());
    expect(source.el).toHaveFocus();
    expect(source.selectionStart).toBe(5);
    // Still Write mode: Escape closed the palette only.
    expect(useEditor.getState().mode).toBe("write");
  });

  it("not_over_a_dialog_or_another_menu", async () => {
    await readNote();
    // Nor while another menu is open: the dock's own.
    await userEvent.click(screen.getByRole("button", { name: "Note actions" }));
    expect(screen.getAllByRole("menu")).toHaveLength(1);
    shiftF10();
    expect(palette()).toBeNull();
    await userEvent.keyboard("{Escape}");

    // Nor over a dialog the menu opened.
    await userEvent.click(screen.getByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    await screen.findByRole("dialog");
    shiftF10();
    expect(palette()).toBeNull();
  });

  it("nothing_without_an_open_note", async () => {
    server();
    renderApp({ pathname: "/", state: { overview: true } });
    await screen.findByRole("navigation", { name: "Vault actions" });
    expect(shiftF10()).toBe(true);
    expect(palette()).toBeNull();
  });

  it("items_fit_the_mode", async () => {
    await writeNote();
    shiftF10();
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    const labels = within(palette()!).getAllByRole("option").map((o) => o.getAttribute("aria-label"));
    expect(labels).toContain("Duplicate, inbox");
    expect(labels).not.toContain("Find in note, inbox");
    expect(labels).not.toContain("Note history…, inbox");
  });

  it("the_browser_menu_after_the_key_is_kept_away_but_not_a_later_right_click", async () => {
    await readNote();
    fireEvent.keyDown(document.body, { key: "ContextMenu", code: "ContextMenu" });
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    vi.useFakeTimers();
    // Windows raises the browser's menu after the key's keyup.
    fireEvent.keyUp(document.activeElement!, { key: "ContextMenu", code: "ContextMenu" });
    expect(fireEvent.contextMenu(document.activeElement!)).toBe(false);
    act(() => vi.advanceTimersByTime(1000));
    expect(fireEvent.contextMenu(document.body, { button: 2 })).toBe(true);
  });

  it("the_key_held_down_keeps_the_browser_menu_away_while_the_palette_is_open", async () => {
    await readNote();
    shiftF10();
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    expect(fireEvent.keyDown(document.activeElement!, { key: "F10", code: "F10", shiftKey: true, repeat: true })).toBe(false);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});
