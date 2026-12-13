// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { menuText } from "../test/menu";
import { fakeApi, json, renderApp, user } from "../test/app";

const people = (vault: string) => ({ name: "People", path: `/${vault}/People`, folders: [], notes: [] });
// Her own note and an article Wikipedia wrote, side by side in an ordinary vault (external notes design §3).
const tree = (vault: string) => ({
  damaged: 0,
  root: {
    name: vault,
    path: `/${vault}`,
    folders: [people(vault)],
    notes: [
      { name: "inbox.md", path: `/${vault}/inbox.md`, size: 10, kind: "note", mediaType: "text/markdown" },
      { name: "Weimar.md", path: `/${vault}/Weimar.md`, size: 10, kind: "note", mediaType: "text/markdown", source: true },
    ],
  },
});

function api(more: Parameters<typeof fakeApi>[0] = {}, offered = true, { level, articles = true }: { level?: string; articles?: boolean } = {}) {
  const view = tree("Work");
  if (!articles) view.root.notes = view.root.notes.filter((n) => !n.source);
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal", ...(level ? { level } : {}) }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, view),
    "GET /api/notes/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/version/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/version".length)), version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/account/wikipedia": () => json(200, { languages: ["de"], all: ["de", "en"], offered }),
    ...more,
  });
}

async function menuOf(vault: string) {
  renderApp(`/notes/${vault}/inbox.md`);
  await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
  const drawer = screen.getByRole("dialog", { name: "File tree" });
  await userEvent.click(await within(drawer).findByRole("button", { name: `Actions for ${vault}` }));
  return screen.getAllByRole("menuitem").map(menuText);
}

beforeEach(() => {
  window.innerWidth = 390;
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  useOfflineMode.setState({ offline: false });
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("a vault's menu", () => {
  it("offers a vault holding articles Share… and Connect Obsidian…, as any vault (external notes design §3)", async () => {
    api();
    const items = await menuOf("Work");
    expect(items).toEqual(expect.arrayContaining(["Share…", "Connect Obsidian…", "Gallery", "Agent access…", "Export as ZIP…", "Rename vault…", "Delete vault…"]));
  });

  it("offers Add from… in any vault she may write, which opens the dialog at once for its top", async () => {
    api();
    await menuOf("Work");
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Add from…/ }));
    // No submenu between (external notes design §5.1): the dialog itself.
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(await screen.findByRole("dialog", { name: "Add from Wikipedia" })).toHaveTextContent("Into /Work");
  });

  it("offers Add from… in any vault's folder, which opens for that folder", async () => {
    api();
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = screen.getByRole("dialog", { name: "File tree" });
    await userEvent.click(await within(drawer).findByRole("button", { name: "Actions for People" }));
    const items = screen.getAllByRole("menuitem").map(menuText);
    // Under New note, with the other ways to make something here.
    expect(items.indexOf("Add from…")).toBeGreaterThan(items.indexOf("New note here"));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Add from…/ }));
    expect(await screen.findByRole("dialog", { name: "Add from Wikipedia" })).toHaveTextContent("Into /Work/People");
  });

  it("offers Add from… under New note in the dock's New menu, for the open note's folder", async () => {
    api();
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "New" }));
    const items = (await screen.findAllByRole("menuitem")).map(menuText);
    expect(items.indexOf("Add from…")).toBeGreaterThan(items.indexOf("New note"));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Add from…/ }));
    expect(await screen.findByRole("dialog", { name: "Add from Wikipedia" })).toHaveTextContent("Into /Work");
  });

  it("offers a reader neither Add from… nor Update all articles…", async () => {
    api({}, true, { level: "read" });
    const items = await menuOf("Work");
    expect(items).toContain("Gallery");
    for (const gone of ["Add from…", "Update all articles…"]) expect(items).not.toContain(gone);
  });

  it("offers neither Add from… nor Update all articles… where the server offers no source (§5.4)", async () => {
    api({}, false);
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = screen.getByRole("dialog", { name: "File tree" });
    await userEvent.click(await within(drawer).findByRole("button", { name: "Actions for Work" }));
    // The answer is in before the menu is read: Share… needs nothing more, the entries in question wait for it.
    await new Promise((r) => setTimeout(r, 20));
    const items = screen.getAllByRole("menuitem").map(menuText);
    expect(items).toContain("Share…");
    for (const gone of ["Add from…", "Update all articles…"]) expect(items).not.toContain(gone);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(drawer).getByRole("button", { name: "Actions for People" }));
    expect(screen.getAllByRole("menuitem").map(menuText)).not.toContain("Add from…");
  });

  it("offers Update all articles… only in a vault holding an article", async () => {
    api({}, true, { articles: false });
    const items = await menuOf("Work");
    expect(items).toContain("Add from…");
    expect(items).not.toContain("Update all articles…");
  });

  it("offers Update all articles…, which asks for every article of the vault and shows what became of each", async () => {
    const bodies: unknown[] = [];
    api({
      "POST /api/wikipedia/update": async (r) => {
        bodies.push(await r.json());
        return json(200, [
          { input: "/Work/People/Schiller.md", path: "/Work/People/Schiller.md", refusal: null, unchanged: false },
          { input: "/Work/Weimar.md", path: "/Work/Weimar.md", refusal: null, unchanged: true },
          { input: "/Work/Jena.md", path: null, refusal: "Wikipedia asks us to wait; try again in 20 s." },
        ]);
      },
    });
    await menuOf("Work");
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Update all articles…/ }));
    const dialog = await screen.findByRole("dialog", { name: "Update all articles" });
    expect(bodies).toEqual([]);

    await userEvent.click(within(dialog).getByRole("button", { name: "Update all" }));

    const outcomes = await within(dialog).findByRole("list", { name: "What became of them" });
    expect(within(outcomes).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "People/Schiller: updated",
      "Weimar: up to date",
      "Jena: Wikipedia asks us to wait; try again in 20 s.",
    ]);
    expect(within(outcomes).getByRole("link", { name: "updated" })).toHaveAttribute("href", "/notes/Work/People/Schiller.md");
    expect(bodies).toEqual([{ folder: "/Work" }]);
  });

  it("shows the server's sentence when Wikipedia asks the whole update to wait", async () => {
    api({
      "POST /api/wikipedia/update": () =>
        new Response(JSON.stringify({ error: "Wikipedia is busy; try again in 20 seconds." }), { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "20" } }),
    });
    await menuOf("Work");
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Update all articles…/ }));
    const dialog = await screen.findByRole("dialog", { name: "Update all articles" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Update all" }));
    expect(await within(dialog).findByText("Wikipedia is busy; try again in 20 seconds.")).toBeInTheDocument();
  });

  it("offline, dims Update all articles… as needing a connection", async () => {
    api();
    await menuOf("Work");
    await screen.findByRole("menuitem", { name: /^Update all articles…/ });
    act(() => useOfflineMode.setState({ offline: true }));
    const item = screen.getByRole("menuitem", { name: /^Update all articles…/ });
    expect(item).toBeDisabled();
    expect(item).toHaveTextContent("Needs a connection");
  });
});
