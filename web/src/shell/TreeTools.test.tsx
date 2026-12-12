// SPDX-License-Identifier: AGPL-3.0-or-later
import { menuText } from "../test/menu";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const entry = (path: string, extra: Record<string, unknown> = {}) => ({ name: path.split("/").at(-1)!, path, size: 10, kind: "note", mediaType: "text/markdown", version: `v-${path}`, ...extra });
const tree = {
  damaged: 0,
  root: {
    name: "Notes",
    path: "/Notes",
    writtenAt: "2026-11-14T09:00:00Z",
    folders: [
      {
        name: "Garden",
        path: "/Notes/Garden",
        writtenAt: "2026-11-14T09:00:00Z",
        folders: [],
        notes: [entry("/Notes/Garden/beds.md", { writtenAt: "2026-11-14T09:00:00Z", flag: "red" })],
      },
      {
        name: "Pump",
        path: "/Notes/Pump",
        writtenAt: "2026-10-01T09:00:00Z",
        folders: [],
        notes: [entry("/Notes/Pump/Certificate.md", { writtenAt: "2026-10-01T09:00:00Z" }), entry("/Notes/Pump/manual.pdf", { kind: "pdf", mediaType: "application/pdf", writtenAt: "2026-09-01T09:00:00Z" })],
      },
    ],
    notes: [entry("/Notes/inbox.md", { writtenAt: "2026-11-01T09:00:00Z" }), entry("/Notes/later.md", { writtenAt: "2026-11-13T09:00:00Z", flag: "done" })],
  },
};

const drawer = () => screen.getByRole("dialog", { name: "File tree" });
/** The tree's rows as read: a folder by its name, a note by its title. */
const shown = () =>
  within(drawer())
    .queryAllByRole("listitem")
    .map((li) => li.querySelector("[data-tree-row] span")!.textContent);

function signedIn({ level = "owner", root = tree.root, extra = {} }: { level?: string; root?: typeof tree.root; extra?: Parameters<typeof fakeApi>[0] } = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Notes", notes: 4, embeddings: "internal", canWrite: level !== "read", level }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Notes/tree": () => json(200, { ...tree, root }),
    "GET /api/notes/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/search": () => json(200, { results: [], notIndexed: 0, notice: null }),
    "GET /api/version/*": () => json(404, { error: "No such file" }),
    "GET /api/recent": () => json(200, { items: [], more: false, vaults: ["Notes"] }),
    "GET /api/vaults/Notes/trash": () => json(200, { retentionDays: 30, notes: [] }),
    ...extra,
  });
}

/** The tree of Notes with its board. */
const withBoard = { ...tree.root, folders: [{ name: "Board", path: "/Notes/Board", writtenAt: "2026-11-01T09:00:00Z", folders: [], notes: [entry("/Notes/Board/Board.md")] }, ...tree.root.folders] };

/** The toolbar's row above the folders, closed search. */
const toolbar = () => within(drawer()).getByRole("group", { name: "Tools for this vault" });
/** Its targets in their order, each by its accessible name. */
const tools = () => [...toolbar().querySelectorAll("button, a")].map((el) => el.getAttribute("aria-label") ?? el.textContent);

async function openDrawer(options: Parameters<typeof signedIn>[0] = {}) {
  signedIn(options);
  const router = renderApp("/notes/Notes/inbox.md");
  await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
  await within(drawer()).findByText("later");
  return router;
}

async function find(words: string) {
  await userEvent.click(within(drawer()).getByRole("button", { name: "Find in this vault" }));
  const field = within(drawer()).getByRole("searchbox", { name: "Find by name" });
  expect(field).toHaveFocus();
  if (words) await userEvent.type(field, words);
  return field;
}

beforeEach(() => {
  window.innerWidth = 390;
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("finding in the tree", () => {
  it("shows only what matches, and the folders on the way, opened", async () => {
    await openDrawer();
    expect(shown()).toEqual(["Special folders", "Garden", "Pump", "inbox", "later"]);
    await find("pump cert");
    expect(shown()).toEqual(["Pump", "Certificate"]);
    expect(within(drawer()).getByRole("button", { name: /^Pump/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("Escape gives the full tree back", async () => {
    await openDrawer();
    await find("pump");
    expect(shown()).toEqual(["Pump", "Certificate", "manual.pdf"]);
    await userEvent.keyboard("{Escape}");
    // The search closes, the drawer stays.
    expect(within(drawer()).queryByRole("searchbox", { name: "Find by name" })).not.toBeInTheDocument();
    expect(shown()).toEqual(["Special folders", "Garden", "Pump", "inbox", "later"]);
    expect(within(drawer()).getByRole("button", { name: "Find in this vault" })).toHaveFocus();
    // Opened again, it starts empty.
    expect(await find("")).toHaveValue("");
  });

  it("✕ gives the full tree back too", async () => {
    await openDrawer();
    await find("garden");
    await userEvent.click(within(drawer()).getByRole("button", { name: "Close the search" }));
    expect(shown()).toEqual(["Special folders", "Garden", "Pump", "inbox", "later"]);
  });

  it("Nothing called that here.", async () => {
    await openDrawer();
    await find("pump x");
    expect(within(drawer()).queryAllByRole("listitem")).toEqual([]);
    const nothing = within(drawer()).getByText("Nothing called that here.");
    const next = within(drawer()).getByRole("button", { name: "Search the contents…" });
    expect(nothing.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(drawer()).queryByText(/No notes yet/)).not.toBeInTheDocument();
  });

  it("Search the contents… opens the search with the words", async () => {
    await openDrawer();
    await find("pump cert");
    await userEvent.click(within(drawer()).getByRole("button", { name: "Search the contents…" }));
    const sheet = await screen.findByRole("dialog", { name: "Search" });
    expect(within(sheet).getByRole("searchbox", { name: "Search" })).toHaveValue("pump cert");
    // On a phone the drawer gives way to the sheet.
    expect(screen.queryByRole("dialog", { name: "File tree" })).not.toBeInTheDocument();
  });

  it("the chips wrap onto further rows instead of scrolling, named apart from the note's flag", async () => {
    await openDrawer();
    await find("");
    const flags = within(drawer()).getByRole("group", { name: "Find by flag" });
    expect(flags).toHaveClass("flex-wrap");
    expect(flags).not.toHaveClass("flex-nowrap");
    expect(flags).not.toHaveClass("overflow-x-auto");
    expect(within(drawer()).queryByRole("group", { name: "Flag" })).not.toBeInTheDocument();
  });

  it("a pressed chip stays shown while it is pressed, even when no note carries its flag any more", async () => {
    let root = tree.root;
    signedIn({ extra: { "GET /api/vaults/Notes/tree": () => json(200, { ...tree, root }) } });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp("/notes/Notes/inbox.md", queryClient);
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("later");
    await find("");
    const flags = () => within(drawer()).getByRole("group", { name: "Find by flag" });
    await userEvent.click(within(flags()).getByRole("button", { name: "Red" }));
    // The red note loses its flag elsewhere.
    root = { ...tree.root, folders: tree.root.folders.map((f) => ({ ...f, notes: f.notes.map((n) => ({ ...n, flag: undefined })) })) };
    await act(() => queryClient.invalidateQueries({ queryKey: ["tree", "Notes"] }));
    await waitFor(() => expect(shown()).toEqual([]));
    expect(within(flags()).getAllByRole("button").map((b) => b.textContent)).toEqual(["Any flag", "Red", "Done"]);
    expect(within(flags()).getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");
    // Let go, it goes.
    await userEvent.click(within(flags()).getByRole("button", { name: "Red" }));
    expect(within(flags()).getAllByRole("button").map((b) => b.textContent)).toEqual(["Any flag", "Done"]);
  });

  it("shows no chips where no note carries a flag", async () => {
    const plain = { ...tree.root, folders: tree.root.folders.map((f) => ({ ...f, notes: f.notes.map((n) => ({ ...n, flag: undefined })) })), notes: tree.root.notes.map((n) => ({ ...n, flag: undefined })) };
    await openDrawer({ root: plain });
    await find("");
    expect(within(drawer()).queryByRole("group", { name: "Find by flag" })).not.toBeInTheDocument();
    expect(within(drawer()).queryByRole("button", { name: "Any flag" })).not.toBeInTheDocument();
    expect(within(drawer()).getByRole("button", { name: "Search the contents…" })).toBeInTheDocument();
  });

  it("the field is a 48 px target", async () => {
    await openDrawer();
    expect(await find("")).toHaveClass("h-12");
  });

  it("a flag chip, one at a time, with the words or alone", async () => {
    await openDrawer();
    await find("");
    const flags = within(drawer()).getByRole("group", { name: "Find by flag" });
    // Only the flags some note of this vault carries, in the flags' order.
    expect(within(flags).getAllByRole("button").map((b) => b.textContent)).toEqual(["Any flag", "Red", "Done"]);
    await userEvent.click(within(flags).getByRole("button", { name: "Any flag" }));
    expect(shown()).toEqual(["Garden", "beds", "later"]);
    await userEvent.click(within(flags).getByRole("button", { name: "Done" }));
    expect(within(flags).getByRole("button", { name: "Any flag" })).toHaveAttribute("aria-pressed", "false");
    expect(within(flags).getByRole("button", { name: "Done" })).toHaveAttribute("aria-pressed", "true");
    expect(shown()).toEqual(["later"]);
    await userEvent.type(within(drawer()).getByRole("searchbox", { name: "Find by name" }), "garden");
    expect(shown()).toEqual([]);
    // Pressed again, the chip lets go.
    await userEvent.click(within(flags).getByRole("button", { name: "Done" }));
    expect(shown()).toEqual(["Garden", "beds"]);
  });
});

describe("the toolbar", () => {
  it("is one row directly above the folders: the tree's tools first, then Find, History and the vault's menu", async () => {
    await openDrawer({ root: withBoard });
    expect(tools()).toEqual([
      "New note",
      "New folder",
      "Sort: Name, A to Z",
      "Show current note",
      "Collapse all",
      "Find in this vault",
      "History",
      "Actions for Notes",
    ]);
    expect(toolbar().compareDocumentPosition(within(drawer()).getAllByRole("list")[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One menu, in one place: the vault's name has none beside it any more.
    const menus = within(drawer()).getAllByRole("button", { name: "Actions for Notes" });
    expect(menus).toHaveLength(1);
    expect(toolbar()).toContainElement(menus[0]);
  });

  it("New note is the one with words, in the accent; every icon is a 48 px target named by its label and its tooltip", async () => {
    await openDrawer({ root: withBoard });
    const newNote = within(toolbar()).getByRole("button", { name: "New note" });
    expect(newNote).toHaveClass("min-h-12");
    expect(newNote).toHaveTextContent("New note");
    expect(newNote.querySelector(".bg-accent")).not.toBeNull();
    const icons = [...toolbar().querySelectorAll("button, a")].filter((el) => el !== newNote);
    expect(icons).toHaveLength(7);
    for (const icon of icons) {
      expect(icon).toHaveClass("size-12");
      expect(icon).toHaveAttribute("title", icon.getAttribute("aria-label"));
      expect(icon.textContent).toBe("");
    }
  });

  it("offers no New note, New folder or Upload… to someone who only reads", async () => {
    await openDrawer({ level: "read" });
    expect(tools()).toEqual(["Sort: Name, A to Z", "Show current note", "Collapse all", "Find in this vault", "History", "Actions for Notes"]);
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    expect(screen.queryByRole("menuitem", { name: "Upload…" })).not.toBeInTheDocument();
  });

  it("New note makes a note in the open note's folder, here the vault's root", async () => {
    let body: unknown;
    const router = await openDrawer({
      extra: {
        "PUT /api/notes/Notes/Untitled.md": async (r) => {
          body = await r.json();
          return json(201, { path: "/Notes/Untitled.md", content: "# ", version: "v1", lastWriter: "ada", lastWriteAt: "2026-11-15T09:00:00Z" });
        },
      },
    });
    await userEvent.click(within(toolbar()).getByRole("button", { name: "New note" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Notes/Untitled.md"));
    expect(body).toEqual({ content: "# " });
  });

  it("Upload… in the vault's menu opens the upload into the vault's root", async () => {
    await openDrawer();
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Upload…" }));
    expect(await screen.findByRole("dialog", { name: "Upload" })).toBeInTheDocument();
    expect(useEditor.getState().upload?.folder).toBe("/Notes");
  });

  it("has no Calendar or Board: they are entries above the tree", async () => {
    await openDrawer({ root: withBoard });
    expect(within(toolbar()).queryByRole("button", { name: "Calendar" })).not.toBeInTheDocument();
    expect(within(toolbar()).queryByRole("button", { name: "Board" })).not.toBeInTheDocument();
    await userEvent.click(within(drawer()).getByRole("button", { name: "Calendar & tasks" }));
    expect(within(drawer()).getByRole("button", { name: "Calendar" })).toBeInTheDocument();
    expect(within(drawer()).getByRole("button", { name: "Board" })).toBeInTheDocument();
  });

  it("History is the clock, and opens the vault's History hub at Changes (spec §3, §4)", async () => {
    const router = await openDrawer();
    const item = within(toolbar()).getByRole("link", { name: "History" });
    expect(item).toHaveAttribute("href", "/history/Notes/changes");
    expect(item.querySelector("svg")).not.toBeNull();
    await userEvent.click(item);
    await waitFor(() => expect(router.state.location.pathname).toBe("/history/Notes/changes"));
    expect(await screen.findByRole("dialog", { name: /History · Notes/ })).toBeInTheDocument();
    expect(useEditor.getState().overlay).toBe("none");
  });

  it("the vault's menu, where the row has room, is its fixed part alone, in blocks (spec §3)", async () => {
    await openDrawer({ root: withBoard });
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    const menu = screen.getByRole("menu");
    // Each block ends at a divider; nothing of the toolbar is here.
    const blocks = [...menu.children].reduce<string[][]>((all, el) => (el.getAttribute("role") === "separator" ? [...all, []] : (all.at(-1)!.push(menuText(el)), all)), [[]]);
    expect(blocks).toEqual([
      ["Upload…", "Gallery", "Trash"],
      ["Share…", "Agent access…", "Connect Obsidian…"],
      ["Read-only"],
      ["Icon…", "Export as ZIP…", "Rename vault…"],
      ["Delete vault…"],
    ]);
  });

  it("Agent access… opens Settings › Access with the new-access dialog, this vault pinned at Write (spec §8)", async () => {
    const router = await openDrawer({
      extra: {
        "GET /api/keys": () => json(200, []),
        "GET /api/connections": () => json(200, []),
        "GET /api/dav-shares": () => json(200, { enabled: true, shares: [] }),
      },
    });
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Agent access…" }));

    const dialog = await screen.findByRole("dialog", { name: "Give an agent access" });
    expect(router.state.location.pathname).toBe("/settings/access/apps");
    // The vault stays out of the address.
    expect(router.state.location.search).toBe("");
    const notes = await within(dialog).findByRole("group", { name: "Notes, from menu" });
    expect(within(notes).getByLabelText("Write")).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: /^App/ })).toBeChecked();
  });

  it("Trash and Delete vault… have different icons, and Delete vault… is red", async () => {
    await openDrawer();
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    const trash = screen.getByRole("menuitem", { name: "Trash" });
    const del = screen.getByRole("menuitem", { name: "Delete vault…" });
    expect(trash.querySelector("svg")!.getAttribute("class")).not.toBe(del.querySelector("svg")!.getAttribute("class"));
    expect(del).toHaveClass("text-danger");
  });

  it("while Find by name is open, the row is the search's: Sort and History drop out, Search the contents… stays", async () => {
    await openDrawer();
    await find("pump");
    expect(within(drawer()).queryByRole("group", { name: "Tools for this vault" })).not.toBeInTheDocument();
    expect(within(drawer()).queryByRole("link", { name: "History" })).not.toBeInTheDocument();
    expect(within(drawer()).queryByRole("button", { name: /^Sort:/ })).not.toBeInTheDocument();
    expect(within(drawer()).getByRole("button", { name: "Search the contents…" })).toBeInTheDocument();
  });
});

describe("the toolbar where the row is narrow", () => {
  let width = 0;
  const observers = new Set<{ target: Element; callback: ResizeObserverCallback }>();
  /** The row's width changes, as the sidebar is resized: every observer of the toolbar hears it. */
  const resize = (next: number) =>
    act(() => {
      width = next;
      for (const o of observers) o.callback([{ target: o.target, contentRect: { width } } as unknown as ResizeObserverEntry], {} as ResizeObserver);
    });

  beforeEach(() => {
    // The phone's drawer at 375 px: 318 px, less its 1 px border and the row's padding.
    width = 301;
    observers.clear();
    // jsdom lays nothing out: the row reports its width through this stand-in, + New note its own.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private callback: ResizeObserverCallback) {}
        observe(target: Element) {
          if (target.getAttribute("aria-label") !== "Tools for this vault") return;
          observers.add({ target, callback: this.callback });
          this.callback([{ target, contentRect: { width } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
        }
        unobserve() {}
        disconnect() {
          for (const o of observers) if (o.callback === this.callback) observers.delete(o);
        }
      },
    );
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.textContent === "New note" ? 100 : 0;
    });
  });

  it("moves tools by priority to the top of ⋯, the tree's block then the views', following the width live", async () => {
    await openDrawer({ root: withBoard });
    // 301 px: the tree's tools (priority 1) go first, then the views from the right.
    expect(tools()).toEqual(["New note", "New folder", "Find in this vault", "History", "Actions for Notes"]);
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    const items = screen.getAllByRole("menuitem").map(menuText);
    // Sort… names the order shown.
    expect(items.slice(0, 4)).toEqual(["Sort…Name, A to Z", "Show current note", "Collapse all", "Upload…"]);
    // Once each, and a divider after each block.
    expect(items.filter((i) => i === "Collapse all")).toHaveLength(1);
    expect(screen.getByRole("menuitem", { name: "Collapse all" }).nextElementSibling).toHaveAttribute("role", "separator");
    await userEvent.keyboard("{Escape}");

    // Wider: everything is back in the row, and the menu is its fixed part.
    resize(700);
    expect(tools()).toHaveLength(8);
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    expect(screen.getAllByRole("menuitem")[0]).toHaveTextContent("Upload…");
    await userEvent.keyboard("{Escape}");

    // Medium: New note and New folder; the views follow the tree's tools into ⋯, in the toolbar's order.
    resize(220);
    expect(tools()).toEqual(["New note", "New folder", "Actions for Notes"]);
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    expect(screen.getAllByRole("menuitem").map(menuText).slice(0, 6)).toEqual(["Sort…Name, A to Z", "Show current note", "Collapse all", "Find in this vault…", "History…", "Upload…"]);
    // Sort… opens its six orders in place, the one shown ticked.
    await userEvent.click(screen.getByRole("menuitem", { name: /^Sort…/ }));
    expect(screen.getByRole("menuitemradio", { name: "Name, A to Z" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Modified, newest first" }));
    // The board's folder and Prompts, ones the app uses, stay first in any order, folded under their row.
    expect(shown()).toEqual(["Special folders", "Garden", "Pump", "later", "inbox"]);
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Find in this vault…" }));
    expect(within(drawer()).getByRole("searchbox", { name: "Find by name" })).toHaveFocus();
    // Closed again, the focus goes back to ⋯, where Find sits.
    await userEvent.keyboard("{Escape}");
    expect(within(toolbar()).getByRole("button", { name: "Actions for Notes" })).toHaveFocus();

    // Narrowest: New folder… joins the tree's block, first.
    resize(150);
    expect(tools()).toEqual(["New note", "Actions for Notes"]);
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    expect(screen.getAllByRole("menuitem").map(menuText).slice(0, 2)).toEqual(["New folder…", "Sort…Modified, newest first"]);
  });

  it("cuts the row again when New note comes, as the person may write after all", async () => {
    let level = "read";
    signedIn({ extra: { "GET /api/vaults": () => json(200, [{ name: "Notes", notes: 4, embeddings: "internal", canWrite: level !== "read", level }]) } });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp("/notes/Notes/inbox.md", queryClient);
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("later");
    expect(tools()).toEqual(["Sort: Name, A to Z", "Show current note", "Collapse all", "Find in this vault", "History", "Actions for Notes"]);
    level = "write";
    await act(() => queryClient.invalidateQueries({ queryKey: ["vaults"] }));
    await waitFor(() => expect(tools()).toEqual(["New note", "New folder", "Find in this vault", "History", "Actions for Notes"]));
  });

  it("History… from ⋯ does what its button does", async () => {
    const router = await openDrawer();
    resize(220);
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Actions for Notes" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "History…" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/history/Notes/changes"));
    expect(useEditor.getState().overlay).toBe("none");
  });
});

describe("the empty tree", () => {
  const empty = { ...tree.root, folders: [], notes: [] };

  it("points to New note", async () => {
    signedIn({ root: empty });
    renderApp("/notes/Notes");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    expect(await within(drawer()).findByText("No notes yet. Make the first with + New note above.")).toBeInTheDocument();
  });

  it("says only that to someone who reads", async () => {
    signedIn({ root: empty, level: "read" });
    renderApp("/notes/Notes");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    expect(await within(drawer()).findByText("No notes yet.")).toBeInTheDocument();
    expect(within(drawer()).queryByText(/New note/)).not.toBeInTheDocument();
  });
});

describe("the tree's order", () => {
  const sort = () => within(toolbar()).getByRole("button", { name: /^Sort:/ });
  const choose = async (label: string) => {
    await userEvent.click(sort());
    await userEvent.click(screen.getByRole("menuitem", { name: new RegExp(`^${label}`) }));
  };

  it("Sort ▾ offers six orders, the one shown ticked, and names it", async () => {
    await openDrawer();
    await userEvent.click(sort());
    expect(screen.getAllByRole("menuitem").map(menuText)).toEqual([
      "Name, A to Z ✓",
      "Name, Z to A",
      "Modified, newest first",
      "Modified, oldest first",
      "Created, newest first",
      "Created, oldest first",
    ]);
    await userEvent.keyboard("{Escape}");
    await choose("Modified, newest first");
    expect(sort()).toHaveAccessibleName("Sort: Modified, newest first");
    expect(shown()).toEqual(["Special folders", "Garden", "Pump", "later", "inbox"]);
    await userEvent.click(within(drawer()).getByRole("button", { name: /^Pump/ }));
    expect(shown()).toEqual(["Special folders", "Garden", "Pump", "Certificate", "manual.pdf", "later", "inbox"]);
    await choose("Name, Z to A");
    expect(shown()).toEqual(["Special folders", "Pump", "manual.pdf", "Certificate", "Garden", "later", "inbox"]);
  });

  it("the choice is remembered on the device, for this vault", async () => {
    await openDrawer();
    await choose("Modified, newest first");
    expect(localStorage.getItem("kumbu.treeOrder.Notes")).toBe("changed");
    await userEvent.click(screen.getByRole("button", { name: "Close file tree" }));
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await waitFor(() => expect(sort()).toHaveAccessibleName("Sort: Modified, newest first"));
    expect(shown()).toEqual(["Special folders", "Garden", "Pump", "later", "inbox"]);
  });

  it("the order holds for what a search finds", async () => {
    localStorage.setItem("kumbu.treeOrder.Notes", "changed");
    await openDrawer();
    await find("e");
    expect(shown()).toEqual(["Garden", "beds", "Pump", "Certificate", "later"]);
  });
});

describe("the tree's structure tools", () => {
  it("New folder asks for a name in the open note's folder", async () => {
    const fetch = signedIn({ extra: { "PUT /api/files/Notes/Pump/Parts/.vaultkeep": () => json(200, { path: "/Notes/Pump/Parts/.vaultkeep", version: "v1" }) } });
    renderApp("/notes/Notes/Pump/Certificate.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("later");
    await userEvent.click(within(toolbar()).getByRole("button", { name: "New folder" }));
    const dialog = await screen.findByRole("dialog", { name: /New folder/ });
    expect(within(dialog).getByRole("textbox")).toHaveFocus();
    await userEvent.type(within(dialog).getByRole("textbox"), "Parts");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create folder" }));
    await waitFor(() => expect(fetch.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`)).toContain("PUT /api/files/Notes/Pump/Parts/.vaultkeep"));
  });

  it("Collapse all closes every folder; Show current note opens the way to the open note and puts the focus on it", async () => {
    signedIn();
    renderApp("/notes/Notes/Pump/Certificate.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("later");
    act(() => useEditor.getState().toggleFolder("/Notes/Garden"));
    expect(shown()).toContain("beds");
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Collapse all" }));
    expect(shown()).toEqual(["Special folders", "Garden", "Pump", "inbox", "later"]);
    await userEvent.click(within(toolbar()).getByRole("button", { name: "Show current note" }));
    expect(shown()).toEqual(["Special folders", "Garden", "Pump", "Certificate", "manual.pdf", "inbox", "later"]);
    await waitFor(() => expect(within(drawer()).getByRole("button", { name: /^Certificate/ })).toHaveFocus());
    expect(within(drawer()).getByRole("button", { name: /^Certificate/ })).toHaveAttribute("aria-current", "page");
  });
});

describe("the toolbar on the desktop", () => {
  it("the docked sidebar finds as the drawer does, and Escape leaves it open", async () => {
    window.innerWidth = 1280;
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    signedIn();
    renderApp("/notes/Notes/inbox.md");
    const sidebar = await screen.findByRole("complementary", { name: "File tree" });
    await within(sidebar).findByText("later");
    // The same row, docked: above the folders, with the vault's one menu.
    const row = within(sidebar).getByRole("group", { name: "Tools for this vault" });
    expect(within(sidebar).getAllByRole("button", { name: "Actions for Notes" })).toEqual([within(row).getByRole("button", { name: "Actions for Notes" })]);
    await userEvent.click(within(sidebar).getByRole("button", { name: "Find in this vault" }));
    await userEvent.type(within(sidebar).getByRole("searchbox", { name: "Find by name" }), "cert");
    expect(within(sidebar).getAllByRole("listitem").map((li) => li.querySelector("[data-tree-row] span")!.textContent)).toEqual(["Pump", "Certificate"]);
    await userEvent.keyboard("{Escape}");
    expect(within(sidebar).getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByRole("complementary", { name: "File tree" })).toBeVisible();
  });
});

describe("the toolbar offline", () => {
  it("keeps what needs a connection in its place, dimmed, with the reason as its title", async () => {
    await openDrawer({ root: withBoard });
    act(() => useOfflineMode.setState({ offline: true }));
    for (const name of ["New folder", "History"]) {
      const link = name === "History";
      const target = within(toolbar()).getByRole(link ? "link" : "button", { name });
      if (link) expect(target).toHaveAttribute("aria-disabled", "true");
      else expect(target).toBeDisabled();
      expect(target).toHaveAttribute("title", "Needs a connection");
    }
    expect(within(toolbar()).getByRole("button", { name: "Find in this vault" })).toBeEnabled();
    expect(within(toolbar()).getByRole("button", { name: "New note" })).toBeEnabled();
  });
});
