// SPDX-License-Identifier: AGPL-3.0-or-later
import { menuText } from "../test/menu";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeFolder } from "../api/notes";
import { NEEDS_CONNECTION, useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";

const note = (path: string) => ({ name: path.split("/").at(-1)!, path, size: 10, kind: "note", mediaType: "text/markdown" });
const folder = (path: string, folders: TreeFolder[] = [], notes: ReturnType<typeof note>[] = []): TreeFolder => ({
  name: path.split("/").at(-1)!,
  path,
  folders,
  notes,
});

/** `/Work/A` holds only the kept folder `/Work/A/B`; `/Work/Drafts` holds a note. */
const startTree = () => folder("/Work", [folder("/Work/A", [folder("/Work/A/B")]), folder("/Work/Drafts", [], [note("/Work/Drafts/plan.md")])], [note("/Work/inbox.md")]);

const marker = { path: "", mediaType: "application/octet-stream", size: 0, version: "e3b0c44298fc", lastWriter: "ada", lastWriteAt: "2026-10-30T09:00:00Z" };

let root: TreeFolder;

function api(extra: Parameters<typeof fakeApi>[0] = {}) {
  root = startTree();
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root }),
    "GET /api/notes/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/version/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/version".length)), version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    ...extra,
  });
}

/** A PUT of a marker that makes its folder in the tree served from then on (`parent.folders`). */
const makes = (parent: () => TreeFolder, path: string) => () => {
  parent().folders.push(folder(path));
  return json(201, { ...marker, path: `${path}/.vaultkeep` });
};

const drawer = () => screen.getByRole("dialog", { name: "File tree" });
/** The app's own folders unfolded on this device, as the tests that open them want them. */
const unfoldSpecial = () => localStorage.setItem("kumbu.query.tree:/Work/#special", "true");
const specialRow = (n: number) => within(drawer()).getByRole("button", { name: `Special folders(${n})` });
const folderRow = (name: string) => within(drawer()).getByRole("button", { name: new RegExp(`^${name}\\d+\\s*items?$`) });
const requests = (fetch: ReturnType<typeof fakeApi>, method: string) => fetch.mock.calls.map(([r]) => r as Request).filter((r) => r.method === method);

/** One of the drawer's sections, which take turns: Files is the one open at first. */
const openSection = (name: string) => userEvent.click(within(drawer()).getByRole("button", { name: new RegExp(`^${name}`) }));

async function openDrawer() {
  renderApp("/notes/Work/inbox.md");
  await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
  await within(drawer()).findByText("Drafts");
}

async function menuOf(name: string) {
  await userEvent.click(within(drawer()).getByRole("button", { name: `Actions for ${name}` }));
  return screen.getAllByRole("menuitem").map(menuText);
}

async function createFolder(name: string) {
  const dialog = await screen.findByRole("dialog", { name: "New folder" });
  await userEvent.type(within(dialog).getByLabelText("Name"), name);
  await userEvent.click(within(dialog).getByRole("button", { name: "Create folder" }));
  return dialog;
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

describe("new folders", () => {
  it("New folder in a folder's menu writes the marker and selects the folder", async () => {
    const fetch = api({ "PUT /api/files/Work/Drafts/Inbox/.vaultkeep": makes(() => root.folders[1], "/Work/Drafts/Inbox") });
    await openDrawer();
    const items = await menuOf("Drafts");
    expect(items.indexOf("New folder…")).toBe(items.indexOf("New note from template…") + 1);
    await userEvent.click(screen.getByRole("menuitem", { name: "New folder…" }));
    const dialog = await createFolder("  Inbox ");

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const [put] = requests(fetch, "PUT");
    expect(new URL(put.url).pathname).toBe("/api/files/Work/Drafts/Inbox/.vaultkeep");
    expect((await put.arrayBuffer()).byteLength).toBe(0);
    // Drafts opens to show it, and the new folder is the one marked and focused.
    const inbox = await waitFor(() => folderRow("Inbox"));
    expect(inbox).toHaveAttribute("aria-current", "true");
    expect(inbox).toHaveFocus();
    expect(folderRow("Drafts")).not.toHaveAttribute("aria-current");
  });

  it("the mark ends with a note opened, and the focus goes to the folder once only", async () => {
    api({ "PUT /api/files/Work/Drafts/Inbox/.vaultkeep": makes(() => root.folders[1], "/Work/Drafts/Inbox") });
    await openDrawer();
    await menuOf("Drafts");
    await userEvent.click(screen.getByRole("menuitem", { name: "New folder…" }));
    await createFolder("Inbox");
    await waitFor(() => expect(folderRow("Inbox")).toHaveFocus());

    // Drafts closed and opened again: Inbox is shown anew, yet the focus stays where it is.
    await userEvent.click(folderRow("Drafts"));
    await userEvent.click(folderRow("Drafts"));
    expect(folderRow("Inbox")).toHaveAttribute("aria-current", "true");
    expect(folderRow("Drafts")).toHaveFocus();

    await userEvent.click(within(drawer()).getByRole("button", { name: "plan" }));
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("Drafts");
    expect(folderRow("Inbox")).not.toHaveAttribute("aria-current");
    expect(useEditor.getState().selectedFolder).toBeNull();
  });

  it("New folder in the toolbar and in the dock", async () => {
    const fetch = api({
      "PUT /api/files/Work/Ideas/.vaultkeep": makes(() => root, "/Work/Ideas"),
      // Made meanwhile, elsewhere: there is the folder, as asked.
      "PUT /api/files/Work/Drafts/Later/.vaultkeep": () => {
        root.folders[1].folders.push(folder("/Work/Drafts/Later"));
        return json(409, { error: "Drafts/Later/.vaultkeep exists already.", current: { ...marker, path: "/Work/Drafts/Later/.vaultkeep" } });
      },
    });
    await openDrawer();
    await userEvent.click(within(drawer()).getByRole("button", { name: "New folder" }));
    await createFolder("Ideas");
    await waitFor(() => expect(folderRow("Ideas")).toHaveAttribute("aria-current", "true"));

    await userEvent.click(screen.getByRole("button", { name: "Close file tree" }));
    await userEvent.click(screen.getByRole("button", { name: "New" }));
    expect(screen.getAllByRole("menuitem").map(menuText)).toEqual(["New note", "New folder…", "Upload"]);
    // The dock's folder: the open note's, which is the vault's root here.
    await userEvent.click(screen.getByRole("menuitem", { name: "New folder…" }));
    await createFolder("Drafts/Later");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New folder" })).not.toBeInTheDocument());
    expect(requests(fetch, "PUT").map((r) => new URL(r.url).pathname)).toEqual(["/api/files/Work/Ideas/.vaultkeep", "/api/files/Work/Drafts/Later/.vaultkeep"]);
    expect(useEditor.getState().selectedFolder).toBe("/Work/Drafts/Later");
    expect(useEditor.getState().expandedFolders["/Work/Drafts"]).toBe(true);
  });

  it("a name that exists as a folder says so, selects it and writes nothing", async () => {
    const fetch = api();
    await openDrawer();
    await userEvent.click(within(drawer()).getByRole("button", { name: "New folder" }));
    const dialog = await createFolder("Drafts");

    expect(await within(dialog).findByRole("alert")).toHaveTextContent('A folder named "Drafts" exists already.');
    expect(folderRow("Drafts")).toHaveAttribute("aria-current", "true");
    // The dialog keeps the focus while it is open.
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(requests(fetch, "PUT")).toEqual([]);
  });

  it("refuses an empty, \".\" or \"..\" segment, which would write elsewhere, and finds a folder by a name ending in a slash", async () => {
    const fetch = api();
    await openDrawer();
    await menuOf("Drafts");
    await userEvent.click(screen.getByRole("menuitem", { name: "New folder…" }));
    const dialog = await createFolder(".");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("A folder name can't be empty, “.” or “..”.");

    const field = within(dialog).getByLabelText("Name");
    await userEvent.clear(field);
    // A new name, and what was said against the last one goes.
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.type(field, "../Ideas");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create folder" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("A folder name can't be empty, “.” or “..”.");
    await userEvent.clear(field);
    await userEvent.type(field, "x//y");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create folder" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("A folder name can't be empty, “.” or “..”.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await userEvent.click(within(drawer()).getByRole("button", { name: "New folder" }));
    const again = await createFolder("Drafts/");
    expect(await within(again).findByRole("alert")).toHaveTextContent('A folder named "Drafts" exists already.');
    expect(folderRow("Drafts")).toHaveAttribute("aria-current", "true");
    expect(requests(fetch, "PUT")).toEqual([]);
  });

  it("a refused name shows the server's sentence", async () => {
    api({ "PUT /api/files/Work/Drafts/con/.vaultkeep": () => json(400, { error: "A name can't be con." }) });
    await openDrawer();
    await menuOf("Drafts");
    await userEvent.click(screen.getByRole("menuitem", { name: "New folder…" }));
    const dialog = await createFolder("con");

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("A name can't be con.");
    expect(useEditor.getState().selectedFolder).toBeNull();
  });
});

describe("a menu inside the phone drawer", () => {
  it("is drawn inside the drawer but outside its scrolling list, Escape closes it before the drawer and Tab stays within the dialog", async () => {
    api();
    await openDrawer();
    const trigger = within(drawer()).getByRole("button", { name: "Actions for Work" });
    await userEvent.click(trigger);
    const menu = screen.getByRole("menu");
    expect(drawer().contains(menu)).toBe(true);
    expect(menu.closest("ul")).toBeNull();

    await userEvent.tab();
    expect(within(menu).getAllByRole("menuitem")[0]).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger).toHaveFocus();
    expect(drawer()).toBeInTheDocument();

    await userEvent.click(trigger);
    await userEvent.tab();
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    for (let i = 1; i <= items.length; i++) await userEvent.tab();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(drawer().contains(document.activeElement)).toBe(true);

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "File tree" })).toBeNull();
  });
});

describe("moving a folder to the trash", () => {
  const restored = { ...marker, path: "/Work/A/B/.vaultkeep" };

  it("is on every folder but the vault's, with what it holds", async () => {
    api();
    await openDrawer();
    // A holds only the kept folder B: no files.
    expect(await menuOf("A")).toContain("Move to trashempty");
    await userEvent.keyboard("{Escape}");
    expect(await menuOf("Drafts")).toContain("Move to trash…1 file");
    await userEvent.keyboard("{Escape}");
    expect((await menuOf("Work")).filter((label) => label.startsWith("Move to trash"))).toEqual([]);
  });

  it("an empty folder goes at once, and Undo brings it back", async () => {
    const fetch = api({
      "POST /api/folders/trash": () => {
        root.folders[0].folders = [];
        return noContent();
      },
      "POST /api/restore/Work/A/B/.vaultkeep": () => {
        root.folders[0].folders = [folder("/Work/A/B")];
        return json(200, restored);
      },
    });
    await openDrawer();
    await userEvent.click(folderRow("A"));
    await menuOf("B");
    await userEvent.click(screen.getByRole("menuitem", { name: /^Move to trash/ }));

    await waitFor(() => expect(within(drawer()).queryByRole("button", { name: /^B\s*\d/ })).not.toBeInTheDocument());
    expect(await Promise.all(requests(fetch, "POST").map((r) => r.json()))).toEqual([{ path: "/Work/A/B/" }]);
    expect(screen.getByRole("status")).toHaveTextContent("“B” moved to trash · Undo");

    await userEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" }));
    await within(drawer()).findByRole("button", { name: /^B\s*\d/ });
    expect(requests(fetch, "POST").map((r) => new URL(r.url).pathname)).toEqual(["/api/folders/trash", "/api/restore/Work/A/B/.vaultkeep"]);
  });

  it("a folder with files asks inside the menu, naming them, before it goes", async () => {
    const fetch = api({
      "POST /api/folders/trash": () => {
        root.folders = root.folders.filter((f) => f.path !== "/Work/Drafts");
        return noContent();
      },
    });
    await openDrawer();
    await menuOf("Drafts");
    await userEvent.click(screen.getByRole("menuitem", { name: /^Move to trash…/ }));

    const menu = screen.getByRole("menu");
    expect(menu).toHaveTextContent("Move “Drafts” to trash?");
    expect(menu).toHaveTextContent("1 note");
    await userEvent.click(within(menu).getByRole("button", { name: "Cancel" }));
    expect(requests(fetch, "POST")).toEqual([]);

    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /^Move to trash…/ }));
    await userEvent.click(within(screen.getByRole("menu")).getByRole("button", { name: "Move 1 file to trash" }));
    await waitFor(() => expect(within(drawer()).queryByText("Drafts")).not.toBeInTheDocument());
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("“Drafts” and 1 file moved to trash · Undo");
  });

  it("copies a folder's path", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    api();
    await openDrawer();
    await menuOf("Drafts");
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy file path" }));
    expect(writeText).toHaveBeenCalledWith("/Work/Drafts");
  });
});

describe("folders of a vault shared with the user", () => {
  const shared = (level: string) =>
    api({ "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal", canWrite: level !== "read", level, owner: '"Alice"', shared: true }]) });

  it("a reader gets no folder actions, and the dock makes nothing", async () => {
    shared("read");
    await openDrawer();
    await userEvent.click(folderRow("A"));
    await within(drawer()).findByText("B");
    // Compile as manuscript… and Copy file path alone: reading is enough for them.
    for (const name of ["A", "B", "Drafts"]) {
      await userEvent.click(within(drawer()).getByRole("button", { name: `Actions for ${name}` }));
      expect(screen.getAllByRole("menuitem").map(menuText)).toEqual(["Compile as manuscript…", "Copy", "Copy file path"]);
      await userEvent.keyboard("{Escape}");
    }
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "New" }));
    expect(screen.getByRole("menuitem", { name: "New folder…" })).toBeDisabled();
  });

  it.each([
    ["write", ["New note here", "New note from template…", "New folder…", "Upload here…", "Compile as manuscript…", "Copy", "Copy file path"]],
    ["maintain", ["New note here", "New note from template…", "New folder…", "Upload here…", "Compile as manuscript…", "Copy", "Copy file path", "Rename or move…", "Move to trashempty"]],
  ])("the board's folder moves or goes only from maintain (%s)", async (level, items) => {
    shared(level);
    root.folders.push(folder("/Work/Board"));
    await openDrawer();
    expect(await menuOf("Board")).toEqual(items);
    await userEvent.keyboard("{Escape}");
    // Any other folder is a writer's to move.
    expect(await menuOf("Drafts")).toContain("Rename or move…");
  });

  it("on a touch device a writer may also take a photo there, after Upload here", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(pointer: coarse)", addEventListener() {}, removeEventListener() {} }));
    localStorage.setItem("kumbu.installHint", "dismissed");
    shared("write");
    root.folders.push(folder("/Work/Board"));
    await openDrawer();
    expect(await menuOf("Board")).toEqual(["New note here", "New note from template…", "New folder…", "Upload here…", "Take photo", "Compile as manuscript…", "Copy", "Copy file path"]);
  });
});

describe("a new note in the board's folder", () => {
  const column = (name: string, needsReason = false) => ({ name, archivable: false, needsReason, cards: [] as unknown[] });
  const boardView = (columns = [column("Ideas"), column("Doing")]) => ({ title: "Work", instructions: null, columns, problems: [] });
  const withCard = (title: string) => {
    const b = boardView();
    b.columns[0].cards = [{ path: `/Work/Board/${title}.md`, title, due: null, overdue: false, tags: [], reason: null }];
    return b;
  };
  /** The vault at `level` (the owner's own without one), with a board whose folder holds `notes`. */
  function boardApi(level: string | null, extra: Parameters<typeof fakeApi>[0] = {}, notes = [note("/Work/Board/Board.md"), note("/Work/Board/Plan.md")]) {
    const vault = level ? { name: "Work", notes: 2, embeddings: "internal", canWrite: level !== "read", level, owner: '"Alice"', shared: true } : { name: "Work", notes: 2, embeddings: "internal" };
    const fetch = api({ "GET /api/vaults": () => json(200, [vault]), "GET /api/vaults/Work/board": () => json(200, boardView()), ...extra });
    root.folders.push(folder("/Work/Board", [folder("/Work/Board/Archive")], notes));
    unfoldSpecial();
    return fetch;
  }
  const posts = (fetch: ReturnType<typeof fakeApi>) =>
    Promise.all(requests(fetch, "POST").filter((r) => new URL(r.url).pathname === "/api/vaults/Work/board/cards").map((r) => r.clone().json()));

  async function newNoteIn(name: string) {
    await menuOf(name);
    await userEvent.click(screen.getByRole("menuitem", { name: "New note here" }));
  }

  it.each([["owner", null], ["write", "write"]])("becomes a card in the first column (%s)", async (_, level) => {
    const fetch = boardApi(level, { "POST /api/vaults/Work/board/cards": () => json(201, withCard("Untitled")) });
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByRole("button", { name: /^Board\d+\s*items?$/ });
    await newNoteIn("Board");

    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Board/Untitled.md"));
    expect(await posts(fetch)).toEqual([{ title: "Untitled", column: "Ideas" }]);
    expect(requests(fetch, "PUT")).toEqual([]);
    expect(useEditor.getState().mode).toBe("write");
  });

  it("goes into the first column a card can start in", async () => {
    const fetch = boardApi(null, {
      "GET /api/vaults/Work/board": () => json(200, boardView([column("Blocked", true), column("Ideas")])),
      "POST /api/vaults/Work/board/cards": () => json(201, withCard("Untitled")),
    });
    await openDrawer();
    await newNoteIn("Board");
    await waitFor(async () => expect(await posts(fetch)).toEqual([{ title: "Untitled", column: "Ideas" }]));
  });

  it("a new note with a name that clashes says so, and changes nothing", async () => {
    const fetch = boardApi(null, {
      "POST /api/vaults/Work/board/cards": () => json(409, { error: "'Untitled' exists already (/Work/Board/Untitled.md); move or update it instead" }),
    });
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByRole("button", { name: /^Board\d+\s*items?$/ });
    await newNoteIn("Board");

    expect(await screen.findByRole("alert")).toHaveTextContent("'Untitled' exists already (/Work/Board/Untitled.md); move or update it instead");
    // The note there, maybe a card already, isn't written over by a plain note.
    expect(requests(fetch, "PUT")).toEqual([]);
    expect(router.state.location.pathname).toBe("/notes/Work/inbox.md");
  });

  it("a refusal for the level shows the server's sentence and writes no plain note instead", async () => {
    // The role was lowered to read since the vault list was read.
    const fetch = boardApi("write", {
      "POST /api/vaults/Work/board/cards": () => json(403, { error: "board add: you can only read vault Work", code: "read-only" }),
    });
    await openDrawer();
    await newNoteIn("Board");

    expect(await screen.findByRole("alert")).toHaveTextContent("you can only read vault Work");
    expect(requests(fetch, "PUT")).toEqual([]);
  });

  it("a reader is offered no new note in the board's folder", async () => {
    boardApi("read");
    await openDrawer();
    await menuOf("Board");
    expect(screen.queryByRole("menuitem", { name: "New note here" })).not.toBeInTheDocument();
  });

  it.each([
    ["a sub-folder of the board's", "Archive", "/api/notes/Work/Board/Archive/Untitled.md", [note("/Work/Board/Board.md")]],
    ["a Board folder without a board", "Board", "/api/notes/Work/Board/Untitled.md", [note("/Work/Board/Plan.md")]],
  ])("in %s it stays a plain note", async (_, name, put, notes) => {
    const fetch = boardApi(null, { [`PUT ${put}`]: () => json(201, { path: decodeURIComponent(put.slice("/api/notes".length)), content: "", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T10:00:00Z" }) }, notes);
    await openDrawer();
    if (name === "Archive") await userEvent.click(folderRow("Board"));
    await newNoteIn(name);

    await waitFor(() => expect(requests(fetch, "PUT").map((r) => new URL(r.url).pathname)).toEqual([put]));
    expect(await posts(fetch)).toEqual([]);
  });
});

describe("the vault's views above the tree", () => {
  /** Work with its calendar's folder (a day note in it) and, with `board`, a board; at `level` (the owner's own without one). */
  function viewsApi(board = true, level: string | null = null, extra: Parameters<typeof fakeApi>[0] = {}) {
    const vault = level ? { name: "Work", notes: 2, embeddings: "internal", canWrite: level !== "read", level, owner: '"Alice"', shared: true } : { name: "Work", notes: 2, embeddings: "internal" };
    const fetch = api({ "GET /api/vaults": () => json(200, [vault]), ...extra });
    root.folders.push(
      folder("/Work/Calendar", [], [note("/Work/Calendar/2026-11-15.md")]),
      folder("/Work/Board", [], board ? [note("/Work/Board/Board.md"), note("/Work/Board/Plan.md")] : [note("/Work/Board/Plan.md")]),
    );
    return fetch;
  }
  const entry = (name: string) => within(drawer()).getByRole("button", { name });
  const entries = () => within(drawer()).getAllByRole("button").filter((b) => ["Calendar", "Board", "Create board"].includes(b.textContent ?? ""));

  it("Calendar and Board come first, before the folders, each with its icon on the left", async () => {
    viewsApi();
    await openDrawer();
    const files = within(drawer()).getByRole("button", { name: "Files" });
    await openSection("Calendar & tasks");
    const [calendar, board] = entries();
    expect(calendar).toHaveTextContent("Calendar");
    expect(board).toHaveTextContent("Board");
    expect(calendar.querySelector("svg")).toHaveClass("lucide-calendar-days");
    expect(board.querySelector("svg")).toHaveClass("lucide-square-kanban");
    expect(calendar.compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(calendar).toHaveAttribute("data-tree-row");
  });

  it.each([
    ["Calendar", "/calendar/Work"],
    ["Board", "/board/Work"],
  ])("%s opens its view in the editor area, closes the drawer and is marked there", async (name, to) => {
    viewsApi();
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("Drafts");
    await openSection("Calendar & tasks");
    await userEvent.click(entry(name));
    await waitFor(() => expect(router.state.location.pathname).toBe(to));
    expect(useEditor.getState().overlay).toBe("none");
    // Still the shell: its top bar names the view under the vault.
    expect(screen.getByRole("button", { name: "Show the file tree" })).toHaveTextContent(`Work${name}`);
    await userEvent.click(screen.getByRole("button", { name: "Open file tree" }));
    // The note last open isn't marked while the view is shown.
    expect(await within(drawer()).findByRole("button", { name: "inbox" })).not.toHaveAttribute("aria-current");
    await openSection("Calendar & tasks");
    expect(entry(name)).toHaveAttribute("aria-current", "page");
  });

  it("a link to the calendar opens it in the shell, in its vault's tree, even with a note open before", async () => {
    viewsApi();
    useEditor.setState({ recentPaths: ["/Work/inbox.md"], activeVault: null });
    const router = renderApp("/calendar/Work");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await openSection("Calendar & tasks");
    expect(await within(drawer()).findByRole("button", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
    expect(router.state.location.pathname).toBe("/calendar/Work");
    expect(useEditor.getState().activeVault).toBe("Work");
  });

  it("without a board, offers Create board to a maintainer, which makes it and opens it", async () => {
    const fetch = viewsApi(false, "maintain", { "POST /api/vaults/Work/board": () => json(201, { title: "Work", instructions: null, columns: [], problems: [] }) });
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("Drafts");
    await openSection("Calendar & tasks");
    expect(within(drawer()).queryByRole("button", { name: "Board" })).not.toBeInTheDocument();
    await userEvent.click(entry("Create board"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/board/Work"));
    expect(requests(fetch, "POST").map((r) => new URL(r.url).pathname)).toEqual(["/api/vaults/Work/board"]);
  });

  it("without a board, offers nothing to someone below maintain", async () => {
    viewsApi(false, "write");
    await openDrawer();
    await openSection("Calendar & tasks");
    expect(entry("Calendar")).toBeInTheDocument();
    expect(entries().map((b) => b.textContent)).toEqual(["Calendar"]);
  });

  it("the Calendar and Board folders are ordinary folders", async () => {
    viewsApi();
    unfoldSpecial();
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("Drafts");
    const calendar = folderRow("Calendar");
    expect(calendar).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(calendar);
    expect(await within(drawer()).findByRole("button", { name: "2026-11-15" })).toBeInTheDocument();
    expect(folderRow("Board")).toHaveAttribute("aria-expanded", "false");
    expect(router.state.location.pathname).toBe("/notes/Work/inbox.md");
  });

  it("the app's own folders, Calendar, Board and Templates at the top, are in the accent's text colour", async () => {
    viewsApi();
    unfoldSpecial();
    root.folders.push(folder("/Work/Templates", [], [note("/Work/Templates/Meeting.md")]), folder("/Work/Notes", [folder("/Work/Notes/Calendar")]));
    await openDrawer();
    for (const name of ["Calendar", "Board", "Templates"]) expect(folderRow(name)).toHaveClass("text-accent-text");
    expect(folderRow("Drafts")).not.toHaveClass("text-accent-text");
    await userEvent.click(folderRow("Notes"));
    expect(within(drawer()).getAllByRole("button", { name: /^Calendar\d/ })[1]).not.toHaveClass("text-accent-text");
  });

  it("the app's own folders come first of the tree, Calendar, Board, then Templates, in any order chosen", async () => {
    viewsApi();
    unfoldSpecial();
    root.folders.push(folder("/Work/Templates", [], [note("/Work/Templates/Meeting.md")]));
    localStorage.setItem("kumbu.treeOrder.Work", "name-desc");
    await openDrawer();
    const before = (a: HTMLElement, b: HTMLElement) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(folderRow("Calendar"), folderRow("Board"))).toBe(true);
    expect(before(folderRow("Board"), folderRow("Templates"))).toBe(true);
    for (const name of ["A", "Drafts"]) expect(before(folderRow("Templates"), folderRow(name))).toBe(true);
  });

  it("the app's own folders fold under one row at the top of the tree that counts them, folded at first", async () => {
    viewsApi();
    root.folders.push(folder("/Work/Templates", [], [note("/Work/Templates/Meeting.md")]));
    await openDrawer();
    const group = specialRow(4);
    expect(group).toHaveAttribute("aria-expanded", "false");
    for (const name of ["Calendar", "Board", "Templates", "Prompts"]) expect(within(drawer()).queryByRole("button", { name: new RegExp(`^${name}\\d`) })).not.toBeInTheDocument();
    // Above the person's own folders, which stay where they were.
    expect(group.compareDocumentPosition(folderRow("A")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(group);
    expect(group).toHaveAttribute("aria-expanded", "true");
    const before = (a: HTMLElement, b: HTMLElement) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(group, folderRow("Calendar"))).toBe(true);
    expect(before(folderRow("Templates"), folderRow("A"))).toBe(true);
    // One step in, under the row that holds them.
    expect(folderRow("Calendar").closest("li")).toHaveStyle({ paddingLeft: "18px" });
    expect(folderRow("A").closest("li")).toHaveStyle({ paddingLeft: "0px" });
    await userEvent.click(group);
    expect(within(drawer()).queryByRole("button", { name: /^Calendar\d/ })).not.toBeInTheDocument();
  });

  it("counts only the app's folders the vault has, and shows no row where it has none", async () => {
    viewsApi(false);
    await openDrawer();
    // Calendar and the Prompts a writer is shown from the start; a Board folder without the board is the person's own.
    expect(specialRow(2)).toBeInTheDocument();
    expect(folderRow("Board")).toBeInTheDocument();
    cleanup();
    api({ "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal", canWrite: false, level: "read", owner: '"Alice"', shared: true }]) });
    await openDrawer();
    expect(within(drawer()).queryByRole("button", { name: /^Special folders/ })).not.toBeInTheDocument();
  });

  it("remembers on this device that they were unfolded", async () => {
    viewsApi();
    await openDrawer();
    await userEvent.click(specialRow(3));
    cleanup();
    viewsApi();
    await openDrawer();
    expect(specialRow(3)).toHaveAttribute("aria-expanded", "true");
    expect(folderRow("Calendar")).toBeInTheDocument();
  });

  it("finding by name shows what it finds in them without the row", async () => {
    viewsApi();
    await openDrawer();
    await userEvent.click(within(drawer()).getByRole("button", { name: "Find in this vault" }));
    await userEvent.type(within(drawer()).getByRole("searchbox", { name: "Find by name" }), "2026-11");
    expect(await within(drawer()).findByRole("button", { name: "2026-11-15" })).toBeInTheDocument();
    expect(within(drawer()).queryByRole("button", { name: /^Special folders/ })).not.toBeInTheDocument();
  });

  it("unfolds for a note open in one of them, and to reveal it", async () => {
    viewsApi();
    renderApp("/notes/Work/Calendar/2026-11-15.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("Drafts");
    // Open with the note in one of them, as the folders on its way are, while the device keeps them folded.
    expect(specialRow(3)).toHaveAttribute("aria-expanded", "true");
    expect(localStorage.getItem("kumbu.query.tree:/Work/#special")).toBeNull();
    await userEvent.click(specialRow(3));
    expect(specialRow(3)).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(within(drawer()).getByRole("button", { name: "Show current note" }));
    expect(specialRow(3)).toHaveAttribute("aria-expanded", "true");
    expect(await within(drawer()).findByRole("button", { name: "2026-11-15" })).toHaveAttribute("aria-current", "page");
  });

  it("Prompts, the folder of the AI actions' prompts, is one of them, after Templates (1.1.0, reserved now)", async () => {
    viewsApi();
    unfoldSpecial();
    root.folders.push(folder("/Work/Templates", [], [note("/Work/Templates/Meeting.md")]), folder("/Work/Prompts", [], [note("/Work/Prompts/Translate.md")]));
    await openDrawer();
    expect(folderRow("Prompts")).toHaveClass("text-accent-text");
    const before = (a: HTMLElement, b: HTMLElement) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(folderRow("Templates"), folderRow("Prompts"))).toBe(true);
    for (const name of ["A", "Drafts"]) expect(before(folderRow("Prompts"), folderRow(name))).toBe(true);
  });

  it("Prompts is in the tree from the start, before anyone makes it: a new note there makes it", async () => {
    viewsApi();
    unfoldSpecial();
    await openDrawer();
    expect(folderRow("Prompts")).toHaveClass("text-accent-text");
    // Not there yet: nothing to move, copy, compile or trash, only something to put in it.
    expect(await menuOf("Prompts")).toEqual(["New note here", "New note from template…", "New folder…", "Upload here…"]);
  });

  it("a reader sees no Prompts that isn't there", async () => {
    viewsApi(true, "read");
    await openDrawer();
    expect(within(drawer()).queryByRole("button", { name: /^Prompts\d/ })).not.toBeInTheDocument();
  });

  it("a Board folder without a board is an ordinary one", async () => {
    viewsApi(false);
    await openDrawer();
    expect(folderRow("Board")).not.toHaveClass("text-accent-text");
  });

  it("offline, they stay, dimmed, with the reason as their title", async () => {
    viewsApi();
    await openDrawer();
    await openSection("Calendar & tasks");
    act(() => useOfflineMode.setState({ offline: true }));
    for (const name of ["Calendar", "Board"]) {
      expect(entry(name)).toBeDisabled();
      expect(entry(name)).toHaveAttribute("title", NEEDS_CONNECTION);
    }
  });
});

describe("deleting the vault from its menu", () => {
  it("the owner's vault menu offers Delete vault…, a member's doesn't", async () => {
    const bodies: unknown[] = [];
    let vaults = [{ name: "Work", notes: 2, embeddings: "internal" }, { name: "Gartenarbeit", notes: 0, embeddings: "internal" }];
    api({
      "GET /api/vaults": () => json(200, vaults),
      "GET /api/keys": () => json(200, []),
      "GET /api/vaults/Gartenarbeit/tree": () => json(200, { damaged: 0, root: folder("/Gartenarbeit") }),
      "POST /api/vaults/Work/delete": async (r) => {
        bodies.push(await r.json());
        vaults = vaults.filter((v) => v.name !== "Work");
        return noContent();
      },
    });
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("Drafts");
    const items = await menuOf("Work");
    expect(items.at(-1)).toBe("Delete vault…");
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete vault…" }));

    // The dialog Settings has: the name typed and the password.
    const dialog = screen.getByRole("alertdialog", { name: "Delete Work forever?" });
    const confirm = within(dialog).getByRole("button", { name: "Delete Work" });
    await userEvent.type(within(dialog).getByLabelText("Type Work to confirm"), "Work");
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Your password"), "my password, long");
    await userEvent.click(confirm);

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(bodies).toEqual([{ password: "my password, long", confirm: "Work" }]);
    // Away from its note, which is gone with it.
    await waitFor(() => expect(router.state.location.pathname).not.toMatch(/^\/notes\/Work\//));
    expect(useEditor.getState().recentPaths.some((p) => p.startsWith("/Work/"))).toBe(false);
  });

  it.each(["write", "maintain"])("a member (%s) is offered no Delete vault…", async (level) => {
    api({ "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal", canWrite: true, level, owner: '"Alice"', shared: true, membership: "m1" }]) });
    await openDrawer();
    const items = await menuOf("Work");
    expect(items).toContain("Shared with you…");
    expect(items).not.toContain("Delete vault…");
  });
});

describe("renaming the vault from its menu", () => {
  it("the owner's vault menu offers Rename vault…, before Delete vault…", async () => {
    api();
    await openDrawer();
    const items = await menuOf("Work");
    expect(items).toContain("Rename vault…");
    expect(items.indexOf("Rename vault…")).toBeLessThan(items.indexOf("Delete vault…"));
    expect(items.at(-1)).toBe("Delete vault…");
  });

  it.each(["read", "write", "maintain"])("a member (%s) is offered no Rename vault…", async (level) => {
    api({ "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal", canWrite: level !== "read", level, owner: '"Alice"', shared: true, membership: "m1" }]) });
    await openDrawer();
    const items = await menuOf("Work");
    expect(items).toContain("Shared with you…");
    expect(items).not.toContain("Rename vault…");
  });

  it("Rename vault… renames the vault and goes on showing the note under the new name", async () => {
    let vaults = [{ name: "Work", notes: 2, embeddings: "internal" }];
    // The list asked for again after the rename answers only when told to.
    let renamed = false;
    let answer: (() => void) | undefined;
    const fetch = api({
      "GET /api/vaults": () => (renamed ? new Promise<Response>((resolve) => (answer = () => resolve(json(200, vaults)))) : json(200, vaults)),
      "GET /api/keys": () => json(200, []),
      "GET /api/connections": () => json(200, []),
      "GET /api/vaults/Work/access": () => json(200, { apiKeys: [], deviceKeys: [], connections: [], members: [], left: [] }),
      "GET /api/vaults/Garten/tree": () => json(200, { damaged: 0, root: folder("/Garten", [], [note("/Garten/inbox.md")]) }),
      "PUT /api/vaults/Work/name": () => {
        vaults = [{ name: "Garten", notes: 2, embeddings: "internal" }];
        renamed = true;
        return noContent();
      },
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = renderApp("/notes/Work/inbox.md", queryClient);
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("Drafts");
    await menuOf("Work");
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename vault…" }));

    const dialog = screen.getByRole("dialog", { name: "Rename Work" });
    const field = within(dialog).getByLabelText("New name");
    await userEvent.clear(field);
    await userEvent.type(field, "Garten");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Rename vault" })).toBeEnabled());
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename vault" }));

    // The dialog was held as chosen: the active vault changing under it doesn't drop its success handler. The note
    // follows at once, not once the refetches are in.
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Garten/inbox.md"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Rename / })).not.toBeInTheDocument());
    expect(answer).toBeDefined();
    answer!();
    expect(requests(fetch, "PUT").map((r) => new URL(r.url).pathname)).toEqual(["/api/vaults/Work/name"]);
    expect(useEditor.getState().activeVault).toBe("Garten");
    // Nor did it turn into a dialog for the new name while it closed.
    expect(requests(fetch, "GET").map((r) => new URL(r.url).pathname)).not.toContain("/api/vaults/Garten/access");
    // Nothing asked again under the old name: not the note still shown as it went, nor the dialog's access list.
    const after = () => fetch.mock.calls.map(([r]) => new URL((r as Request).url).pathname).slice(fetch.mock.calls.findIndex(([r]) => (r as Request).method === "PUT") + 1);
    await waitFor(() => expect(after()).toContain("/api/notes/Garten/inbox.md"));
    expect(after().filter((p) => /^\/api\/[a-z]+\/Work\//.test(p))).toEqual([]);
    // And nothing of the old name stays in the caches, once nothing shows it.
    const old = (k: unknown) => typeof k === "string" && (k === "Work" || k.startsWith("/Work/"));
    await waitFor(() => expect(queryClient.getQueryCache().findAll({ predicate: (q) => q.queryKey.some(old) }).map((q) => q.queryKey)).toEqual([]));
  });
});

describe("leaving the vault from its menu", () => {
  const shared = (level: string) => ({ name: "Work", notes: 2, embeddings: "internal", canWrite: level !== "read", level, owner: '"Alice"', shared: true, membership: "m1" });

  it.each(["read", "write", "maintain"])("a member (%s) has Leave this vault… last in the vault menu", async (level) => {
    api({ "GET /api/vaults": () => json(200, [shared(level)]) });
    await openDrawer();
    const items = await menuOf("Work");
    expect(items.at(-1)).toBe("Leave this vault…");
    expect(items).toContain("Shared with you…");
  });

  it("Leave this vault… opens the dialog and leaves", async () => {
    let vaults = [shared("write")];
    const fetch = api({
      "GET /api/vaults": () => json(200, vaults),
      "POST /api/memberships/m1/leave": () => {
        vaults = [];
        return noContent();
      },
    });
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("Drafts");
    await menuOf("Work");
    await userEvent.click(screen.getByRole("menuitem", { name: "Leave this vault…" }));

    const dialog = screen.getByRole("alertdialog", { name: "Leave Work?" });
    expect(requests(fetch, "POST")).toEqual([]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Leave vault" }));

    await waitFor(() => expect(requests(fetch, "POST").map((r) => new URL(r.url).pathname)).toEqual(["/api/memberships/m1/leave"]));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    // Away from its note, which she can no longer read.
    expect(router.state.location.pathname).toBe("/");
    expect(useEditor.getState().recentPaths.some((p) => p.startsWith("/Work/"))).toBe(false);
  });

  it("the owner's vault menu has no Leave this vault…", async () => {
    api();
    await openDrawer();
    expect(await menuOf("Work")).not.toContain("Leave this vault…");
  });

  it("offline, the folder's and the vault's menus dim what needs a connection and keep the rest", async () => {
    api();
    await openDrawer();
    act(() => useOfflineMode.setState({ offline: true }));
    const item = (name: string) => screen.getByRole("menuitem", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });
    await menuOf("Drafts");
    for (const name of ["New folder…", "Upload here", "Rename or move…"]) {
      expect(item(name)).toBeDisabled();
      expect(item(name)).toHaveTextContent("Needs a connection");
    }
    expect(item("New note here")).toBeEnabled();
    await userEvent.keyboard("{Escape}");

    await menuOf("Work");
    for (const name of ["Upload…", "Trash", "Share…", "Rename vault…", "Connect Obsidian…", "Export as ZIP…", "Delete vault…"])
      expect(item(name)).toBeDisabled();
    // The gallery shows what the copy holds.
    expect(item("Gallery")).toBeEnabled();
  });

  it("offline, the account's links that need a connection stay, dimmed, with the reason as their title", async () => {
    api({ "GET /api/session": () => json(200, { user: { ...user, role: "admin" }, previousSignInAt: null, publishEnabled: true }) });
    await openDrawer();
    await openSection("Me & settings");
    const account = within(drawer()).getByRole("navigation", { name: "Account" });
    await within(account).findByRole("link", { name: "Console" });
    act(() => useOfflineMode.setState({ offline: true }));
    for (const name of ["What's on", "Recent changes", "Me", "Console"]) {
      const link = within(account).getByRole("link", { name: new RegExp(`^${name}`) });
      expect(link).toHaveAttribute("aria-disabled", "true");
      expect(link).toHaveAttribute("title", "Needs a connection");
    }
    // Settings opens on its Offline page, which works offline.
    expect(within(account).getByRole("link", { name: "Settings …" })).toHaveAttribute("href", "/settings/this-device/overview");
  });

  it("counts an admin's open access requests on Settings, which then leads to them", async () => {
    const lea = { id: "r1", name: "Lea", email: "lea@example.org", message: null, createdAt: "2026-12-01T09:00:00Z", expiresAt: "2026-12-31T09:00:00Z" };
    api({
      "GET /api/session": () => json(200, { user: { ...user, role: "admin" }, previousSignInAt: null, publishEnabled: true }),
      "GET /api/admin/access-requests": () => json(200, { requests: [lea, { ...lea, id: "r2" }], full: false, dropped: 0 }),
    });
    await openDrawer();
    // Counted on the section's header while it is closed, too.
    await waitFor(() => expect(within(drawer()).getByRole("button", { name: /^Me & settings.*2 open access requests$/ })).toBeInTheDocument());
    await openSection("Me & settings");
    const account = within(drawer()).getByRole("navigation", { name: "Account" });
    const settings = await within(account).findByRole("link", { name: /^Settings …\s*2 open access requests$/ });
    expect(settings).toHaveAttribute("href", "/settings/admin/access-requests");
  });
});
