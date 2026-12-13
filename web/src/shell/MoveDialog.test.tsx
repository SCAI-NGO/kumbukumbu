// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { movedPath, useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const note = (path: string) => ({ name: path.split("/").at(-1)!, path, size: 10 });
const tree = {
  damaged: 0,
  root: {
    name: "Work",
    path: "/Work",
    folders: [
      { name: "projects", path: "/Work/projects", folders: [{ name: "deep", path: "/Work/projects/deep", folders: [], notes: [note("/Work/projects/deep/plan.md")] }], notes: [] },
      { name: "archive", path: "/Work/archive", folders: [], notes: [note("/Work/archive/old.md")] },
    ],
    notes: [note("/Work/inbox.md")],
  },
};

function api(move: (body: unknown) => Response, extra: Parameters<typeof fakeApi>[0] = {}) {
  const moves: unknown[] = [];
  const fetch = fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/vaults/Work/tree": () => json(200, tree),
    "GET /api/notes/*": (r) =>
      json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "POST /api/move": async (r) => {
      const body = await r.json();
      moves.push(body);
      return move(body);
    },
    ...extra,
  });
  return { moves, fetch };
}

describe("movedPath", () => {
  it("maps a note, and everything below a folder", () => {
    expect(movedPath("/W/a.md", "/W/a.md", "/W/b/a.md")).toBe("/W/b/a.md");
    expect(movedPath("/W/c.md", "/W/a.md", "/W/b/a.md")).toBe("/W/c.md");
    expect(movedPath("/W/p/deep/x.md", "/W/p/", "/W/q")).toBe("/W/q/deep/x.md");
    expect(movedPath("/W/pp/x.md", "/W/p/", "/W/q")).toBe("/W/pp/x.md");
  });
});

describe("the store after a move", () => {
  it("carries the draft and the upload folder along, and opens the target's folder chain", () => {
    useEditor.setState({
      draft: { username: "ada", path: "/W/p/a.md", text: "t", version: "v1" },
      upload: { folder: "/W/p/deep", dropped: null },
      expandedFolders: { "/W/p": true },
    });
    useEditor.getState().moved("/W/p/", "/W/x/y/p");
    const s = useEditor.getState();
    expect(s.draft?.path).toBe("/W/x/y/p/a.md");
    expect(s.upload?.folder).toBe("/W/x/y/p/deep");
    expect(s.expandedFolders).toEqual({ "/W/x/y/p": true, "/W/x": true, "/W/x/y": true });

    useEditor.getState().moved("/W/x/y/p/a.md", "/W/z/b.md");
    expect(useEditor.getState().draft?.path).toBe("/W/z/b.md");
    expect(useEditor.getState().upload?.folder).toBe("/W/x/y/p/deep");
    expect(useEditor.getState().expandedFolders["/W/z"]).toBe(true);
  });
});

describe("Rename or move", () => {
  it("offers an article no other vault, as an article never leaves her Kumbu², and moves her own note beside it anywhere", async () => {
    api(() => json(500, { error: "" }), {
      "GET /api/vaults": () =>
        json(200, [
          { name: "Work", notes: 3, canWrite: true, pending: false },
          { name: "Wiki", notes: 2, canWrite: true, pending: false, kind: "wikipedia" },
        ]),
      "GET /api/vaults/Wiki/tree": () =>
        json(200, { damaged: 0, root: { name: "Wiki", path: "/Wiki", folders: [], notes: [{ ...note("/Wiki/Ada.md"), source: true }, { ...note("/Wiki/Mine.md"), source: false }] } }),
      "GET /api/wikipedia/state": () => json(200, { shown: "en", languages: ["en"], newer: [], gained: [], url: "https://en.wikipedia.org/wiki/Ada", stored: {} }),
    });
    const router = renderApp("/notes/Wiki/Ada.md");
    await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    let dialog = await screen.findByRole("dialog", { name: "Rename or move Ada" });
    await within(dialog).findByRole("option", { name: "Wiki (top level)" });
    expect(within(dialog).queryByLabelText("Vault")).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await act(() => router.navigate("/notes/Wiki/Mine.md"));
    await screen.findByRole("heading", { name: "Mine" });
    await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    dialog = await screen.findByRole("dialog", { name: "Rename or move Mine" });
    expect(await within(dialog).findByLabelText("Vault")).toHaveValue("Wiki");
  });

  it("keeps an article in its vault by its read while the tree is still coming in", async () => {
    api(() => json(500, { error: "" }), {
      "GET /api/vaults": () =>
        json(200, [
          { name: "Work", notes: 3, canWrite: true, pending: false },
          { name: "Wiki", notes: 1, canWrite: true, pending: false, kind: "wikipedia" },
        ]),
      "GET /api/vaults/Wiki/tree": () => new Promise<Response>(() => {}),
      "GET /api/notes/*": () => json(200, { path: "/Wiki/Ada.md", content: "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z", source: true }),
      "GET /api/wikipedia/state": () => json(200, { shown: "en", languages: ["en"], newer: [], gained: [], url: "https://en.wikipedia.org/wiki/Ada", stored: {} }),
    });
    renderApp("/notes/Wiki/Ada.md");
    await screen.findByRole("region", { name: "Wikipedia article" });
    await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename or move Ada" });
    await new Promise((r) => setTimeout(r, 50));

    expect(within(dialog).queryByLabelText("Vault")).not.toBeInTheDocument();
  });

  it("mounts the dialog inside the tap, its name field focused, for iOS to raise the keyboard", async () => {
    api(() => json(500, { error: "" }));
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
    // The shell fetched the dialog ahead; give that a moment to land.
    await new Promise((r) => setTimeout(r, 50));

    fireEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));

    // Within the click itself: rendered directly, not suspending for a chunk already in.
    expect(screen.getByRole("dialog", { name: "Rename or move inbox" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("renames the open note from its menu, says the links were rewritten, and opens it at its new place", async () => {
    const { moves } = api(() => json(200, { message: "moved /Work/inbox.md to /Work/archive/todo.md; rewrote 2 links in /Work/archive/old.md", path: "/Work/archive/todo.md", version: "v2" }));
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));

    const dialog = await screen.findByRole("dialog", { name: "Rename or move inbox" });
    expect(dialog).toHaveTextContent("Links to this note in other notes are updated to the new place");
    const name = within(dialog).getByLabelText("Name");
    expect(name).toHaveFocus();
    await userEvent.clear(name);
    await userEvent.type(name, "todo");
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "Work / archive" })).toBeInTheDocument());
    await userEvent.selectOptions(within(dialog).getByLabelText("Folder"), "/Work/archive");
    await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));

    expect(await within(dialog).findByRole("status")).toHaveTextContent("Rewrote 2 links in /Work/archive/old.md.");
    expect(moves).toEqual([{ from: "/Work/inbox.md", to: "/Work/archive/todo.md", keepLinks: false, exact: false }]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/archive/todo.md"));
    expect(useEditor.getState().recentPaths[0]).toBe("/Work/archive/todo.md");
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: /Rename or move/ })).not.toBeInTheDocument();
  });

  it("asks nothing more for the open note's old name once it is renamed", async () => {
    const { fetch } = api(() => json(200, { message: "moved /Work/inbox.md to /Work/todo.md; no links needed rewriting", path: "/Work/todo.md", version: "v2" }), {
      "GET /api/publications/*": () => json(404, { error: "Not found." }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = renderApp("/notes/Work/inbox.md", queryClient);
    await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename or move inbox" });
    await userEvent.clear(within(dialog).getByLabelText("Name"));
    await userEvent.type(within(dialog).getByLabelText("Name"), "todo");
    await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/todo.md"));
    await screen.findByText("Text.");
    await new Promise((r) => setTimeout(r, 100));

    const sent = fetch.mock.calls.map(([r]) => `${r.method} ${decodeURIComponent(new URL(r.url).pathname)}`);
    const after = sent.slice(sent.indexOf("POST /api/move") + 1);
    expect(after.filter((r) => r.includes("inbox.md"))).toEqual([]);
    expect(after).toContain("GET /api/notes/Work/todo.md");
    // Gone once nothing shows it: a new note at the old name later doesn't show this one's text.
    cleanup();
    expect(queryClient.getQueryData(["note", "/Work/inbox.md"])).toBeUndefined();
  });

  it("moves a folder from the tree, never into itself, and the open note below it follows", async () => {
    const { moves } = api(() => json(200, { message: "moved /Work/projects/ to /Work/archive/projects/ (1); no links needed rewriting", path: null, version: null }));
    const router = renderApp("/notes/Work/projects/deep/plan.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = screen.getByRole("dialog", { name: "File tree" });
    await userEvent.click(await within(drawer).findByRole("button", { name: "Actions for projects" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));

    const dialog = await screen.findByRole("dialog", { name: "Rename or move projects" });
    const folder = within(dialog).getByLabelText("Folder");
    const options = within(folder).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Work (top level)", "Work / archive"]);
    await userEvent.selectOptions(folder, "/Work/archive");
    await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));

    expect(await within(dialog).findByRole("status")).toHaveTextContent("No links needed rewriting.");
    expect(moves).toEqual([{ from: "/Work/projects/", to: "/Work/archive/projects", keepLinks: false, exact: false }]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/archive/projects/deep/plan.md"));
    expect(useEditor.getState().expandedFolders["/Work/archive/projects/deep"]).toBe(true);
  });

  it("renames a folder when only its case changes", async () => {
    const { moves } = api(() => json(200, { message: "moved /Work/archive/ to /Work/Archive/ (1); no links needed rewriting", path: null, version: null }));
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = screen.getByRole("dialog", { name: "File tree" });
    await userEvent.click(await within(drawer).findByRole("button", { name: "Actions for archive" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename or move archive" });
    const name = within(dialog).getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Archive");
    await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(await within(dialog).findByRole("status")).toHaveTextContent("No links needed rewriting.");
    expect(moves).toEqual([{ from: "/Work/archive/", to: "/Work/Archive", keepLinks: false, exact: false }]);
  });

  it("offers no move for the vault's root, and one for every note in the tree", async () => {
    api(() => json(500, {}));
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = screen.getByRole("dialog", { name: "File tree" });
    await userEvent.click(within(drawer).getByRole("button", { name: "Actions for Work" }));
    expect(screen.queryByRole("menuitem", { name: "Rename or move…" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(await within(drawer).findByRole("button", { name: "Actions for inbox" }));
    expect(screen.getByRole("menuitem", { name: "Rename or move…" })).toBeInTheDocument();
  });

  it("refuses a name that is taken by a folder, and shows the server's refusal", async () => {
    const { moves } = api(() => json(409, { error: "There is a note at /Work/archive/old.md already." }));
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename or move inbox" });
    const name = within(dialog).getByLabelText("Name");

    await userEvent.clear(name);
    await userEvent.type(name, "archive.md");
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "Work / archive" })).toBeInTheDocument());
    // A folder is "archive", the note would be "archive.md": not the same, so this one goes to the server.
    await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("There is a note at /Work/archive/old.md already.");
    expect(moves).toHaveLength(1);

    await userEvent.clear(name);
    await userEvent.type(name, "a/b");
    await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(within(dialog).getAllByRole("alert")[0]).toHaveTextContent("A name can't be empty or contain “/”.");
    expect(moves).toHaveLength(1);
  });

  it("moves a note into another vault the user may write, saying what that means, and opens it there", async () => {
    const homeTree = { damaged: 0, root: { name: "Home", path: "/Home", folders: [{ name: "inbox", path: "/Home/inbox", folders: [], notes: [] }], notes: [] } };
    const { moves } = api(() => json(200, { message: "moved /Work/inbox.md to /Home/inbox/inbox.md; the original, with its history, is in Work's trash", path: "/Home/inbox/inbox.md", version: "v1" }), {
      "GET /api/vaults": () =>
        json(200, [
          { name: "Work", notes: 3, canWrite: true },
          { name: "Home", notes: 0, canWrite: true },
          { name: "Shared", notes: 4, canWrite: false },
        ]),
      "GET /api/vaults/Home/tree": () => json(200, homeTree),
    });
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename or move inbox" });

    const vault = await within(dialog).findByLabelText("Vault");
    expect(vault).toHaveValue("Work");
    expect(within(vault).getAllByRole("option").map((o) => o.textContent)).toEqual(["Work", "Home"]);
    await userEvent.selectOptions(vault, "Home");
    expect(dialog).toHaveTextContent("In another vault, links from Work can't follow it");
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "Home / inbox" })).toBeInTheDocument());
    expect(within(dialog).getByLabelText("Folder")).toHaveValue("/Home");
    await userEvent.selectOptions(within(dialog).getByLabelText("Folder"), "/Home/inbox");
    await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));

    expect(await within(dialog).findByRole("status")).toHaveTextContent("Moved.");
    expect(moves).toEqual([{ from: "/Work/inbox.md", to: "/Home/inbox/inbox.md", keepLinks: false, exact: true }]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/inbox/inbox.md"));
  });

  it("offers no vault to choose where the user may write no other", async () => {
    api(() => json(500, { error: "" }), { "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3, canWrite: true }, { name: "Shared", notes: 4, canWrite: false }]) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename or move inbox" });
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "Work / archive" })).toBeInTheDocument());

    expect(within(dialog).queryByLabelText("Vault")).not.toBeInTheDocument();
  });
});
