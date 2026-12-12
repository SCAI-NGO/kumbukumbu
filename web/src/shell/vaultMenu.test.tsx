// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { menuText } from "../test/menu";
import { fakeApi, json, renderApp, user } from "../test/app";

const people = (vault: string) => ({ name: "People", path: `/${vault}/People`, folders: [], notes: [] });
const tree = (vault: string) => ({ damaged: 0, root: { name: vault, path: `/${vault}`, folders: [people(vault)], notes: [{ name: "inbox.md", path: `/${vault}/inbox.md`, size: 10, kind: "note", mediaType: "text/markdown" }] } });

function api() {
  fakeApi({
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

  it("offers her own vault both, so only the kind takes them away", async () => {
    api();
    const items = await menuOf("Work");
    expect(items).toEqual(expect.arrayContaining(["Share…", "Connect Obsidian…"]));
  });
});
