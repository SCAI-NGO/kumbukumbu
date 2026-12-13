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
const tree = (vault: string) => ({ damaged: 0, root: { name: vault, path: `/${vault}`, folders: [people(vault)], notes: [{ name: "inbox.md", path: `/${vault}/inbox.md`, size: 10, kind: "note", mediaType: "text/markdown" }] } });

function api(more: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 1, embeddings: "internal" }, { name: "Wiki", notes: 1, embeddings: "internal", kind: "wikipedia" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, tree("Work")),
    "GET /api/vaults/Wiki/tree": () => json(200, tree("Wiki")),
    "GET /api/notes/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/version/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/version".length)), version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/account/wikipedia": () => json(200, { languages: ["de"], known: ["de", "en"], allowed: true }),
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
  it("offers a Wikipedia vault no sharing, no Obsidian pairing and no WebDAV, as it never leaves her Kumbu²", async () => {
    api();
    const items = await menuOf("Wiki");
    for (const gone of ["Share…", "Connect Obsidian…", "Shared with you…"]) expect(items).not.toContain(gone);
    expect(items.some((i) => /WebDAV/i.test(i))).toBe(false);
    // What stays hers: reading, her own marks and her data.
    expect(items).toEqual(expect.arrayContaining(["Gallery", "Agent access…", "Export as ZIP…", "Rename vault…", "Delete vault…"]));
  });

  it("offers a Wikipedia vault Add articles…, which opens for its top", async () => {
    api();
    expect(await menuOf("Work")).not.toContain("Add articles…");
    cleanup();
    const items = await menuOf("Wiki");
    expect(items).toContain("Add articles…");
    await userEvent.click(screen.getByRole("menuitem", { name: /Add articles…/ }));
    expect(await screen.findByRole("dialog", { name: "Add articles" })).toHaveTextContent("Into Wiki");
  });

  it("offers Add articles here… in a Wikipedia vault's folder, which opens for that folder", async () => {
    api();
    renderApp("/notes/Wiki/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = screen.getByRole("dialog", { name: "File tree" });
    await userEvent.click(await within(drawer).findByRole("button", { name: "Actions for People" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /Add articles here…/ }));
    expect(await screen.findByRole("dialog", { name: "Add articles" })).toHaveTextContent("Into People");
  });

  it("offers no Add articles here… in her own vault's folder", async () => {
    api();
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = screen.getByRole("dialog", { name: "File tree" });
    await userEvent.click(await within(drawer).findByRole("button", { name: "Actions for People" }));
    expect(screen.getAllByRole("menuitem").map(menuText)).not.toContain("Add articles here…");
  });

  it("offers a Wikipedia vault Update all articles…, which asks for every article and shows what became of each", async () => {
    const bodies: unknown[] = [];
    api({
      "POST /api/wikipedia/update": async (r) => {
        bodies.push(await r.json());
        return json(200, [
          { input: "/Wiki/People/Schiller.md", path: "/Wiki/People/Schiller.md", refusal: null, unchanged: false },
          { input: "/Wiki/Weimar.md", path: "/Wiki/Weimar.md", refusal: null, unchanged: true },
          { input: "/Wiki/Jena.md", path: null, refusal: "Wikipedia asks us to wait; try again in 20 s." },
        ]);
      },
    });
    expect(await menuOf("Work")).not.toContain("Update all articles…");
    cleanup();
    expect(await menuOf("Wiki")).toContain("Update all articles…");
    await userEvent.click(screen.getByRole("menuitem", { name: /Update all articles…/ }));
    const dialog = await screen.findByRole("dialog", { name: "Update all articles" });
    expect(bodies).toEqual([]);

    await userEvent.click(within(dialog).getByRole("button", { name: "Update all" }));

    const outcomes = await within(dialog).findByRole("list", { name: "What became of them" });
    expect(within(outcomes).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "People/Schiller: updated",
      "Weimar: up to date",
      "Jena: Wikipedia asks us to wait; try again in 20 s.",
    ]);
    expect(within(outcomes).getByRole("link", { name: "updated" })).toHaveAttribute("href", "/notes/Wiki/People/Schiller.md");
    expect(bodies).toEqual([{}]);
  });

  it("shows the server's sentence when Wikipedia asks the whole update to wait", async () => {
    api({
      "POST /api/wikipedia/update": () =>
        new Response(JSON.stringify({ error: "Wikipedia is busy; try again in 20 seconds." }), { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "20" } }),
    });
    await menuOf("Wiki");
    await userEvent.click(screen.getByRole("menuitem", { name: /Update all articles…/ }));
    const dialog = await screen.findByRole("dialog", { name: "Update all articles" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Update all" }));
    expect(await within(dialog).findByText("Wikipedia is busy; try again in 20 seconds.")).toBeInTheDocument();
  });

  it("offline, dims Update all articles… as needing a connection", async () => {
    api();
    await menuOf("Wiki");
    act(() => useOfflineMode.setState({ offline: true }));
    const item = screen.getByRole("menuitem", { name: /^Update all articles…/ });
    expect(item).toBeDisabled();
    expect(item).toHaveTextContent("Needs a connection");
  });

  it("offers her own vault both, so only the kind takes them away", async () => {
    api();
    const items = await menuOf("Work");
    expect(items).toEqual(expect.arrayContaining(["Share…", "Connect Obsidian…"]));
  });
});
