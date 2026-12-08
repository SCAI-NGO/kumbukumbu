// SPDX-License-Identifier: AGPL-3.0-or-later
import { menuText } from "../test/menu";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeFolder } from "../api/notes";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const note = (path: string) => ({ name: path.split("/").at(-1)!, path, size: 10, kind: "note", mediaType: "text/markdown" });
const folder = (path: string, folders: TreeFolder[] = [], notes: ReturnType<typeof note>[] = []): TreeFolder => ({ name: path.split("/").at(-1)!, path, folders, notes });

const texts: Record<string, string> = {
  "/Work/Templates/Meeting.md": "---\ntype: meeting\n---\n# {{title}}\n\nAttendees:\n",
  "/Work/Templates/Review.md": "## Went well\n",
  "/Work/Meetings/_template.md": "Agenda:\n",
};

let root: TreeFolder;

function api(extra: Parameters<typeof fakeApi>[0] = {}) {
  root = folder(
    "/Work",
    [
      folder("/Work/Templates", [], [note("/Work/Templates/Meeting.md"), note("/Work/Templates/Review.md"), note("/Work/Templates/_template.md")]),
      folder("/Work/Meetings", [], [note("/Work/Meetings/_template.md")]),
      folder("/Work/Drafts", [], [note("/Work/Drafts/plan.md")]),
    ],
    [note("/Work/inbox.md")],
  );
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "UTC" }),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root }),
    "GET /api/notes/*": (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      return json(200, { path, content: texts[path] ?? "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" });
    },
    "PUT /api/notes/*": (r) => json(201, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), version: "v2", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    ...extra,
  });
}

const drawer = () => screen.getByRole("dialog", { name: "File tree" });
const puts = (fetch: ReturnType<typeof fakeApi>) =>
  Promise.all(
    fetch.mock.calls
      .map(([r]) => r as Request)
      .filter((r) => r.method === "PUT")
      .map(async (r) => ({ path: decodeURIComponent(new URL(r.url).pathname), body: (await r.clone().json()) as { content: string } })),
  );

async function openDrawer() {
  renderApp("/notes/Work/inbox.md");
  await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
  await within(drawer()).findByText("Drafts");
}

async function menuOf(name: string) {
  await userEvent.click(within(drawer()).getByRole("button", { name: `Actions for ${name}` }));
  return screen.getAllByRole("menuitem").map(menuText);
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

describe("New note from template…", () => {
  it("is in a folder's menu after New note here, and lists the vault's templates but no folder's default", async () => {
    api();
    await openDrawer();
    const items = await menuOf("Drafts");
    expect(items.indexOf("New note from template…")).toBe(items.indexOf("New note here") + 1);
    await userEvent.click(screen.getByRole("menuitem", { name: "New note from template…" }));

    const dialog = await screen.findByRole("dialog", { name: "New note from template" });
    expect(within(dialog).getByText("In Work / Drafts")).toBeInTheDocument();
    expect(within(dialog).getAllByRole("option").map((o) => o.textContent)).toEqual(["Meeting", "Review"]);
  });

  it("makes an Untitled note in the folder from the chosen template, its title left to type, and opens it to write", async () => {
    const fetch = api();
    await openDrawer();
    await menuOf("Drafts");
    await userEvent.click(screen.getByRole("menuitem", { name: "New note from template…" }));
    const dialog = await screen.findByRole("dialog", { name: "New note from template" });
    await userEvent.type(within(dialog).getByRole("combobox", { name: "Find a template" }), "meet");
    await userEvent.keyboard("{Enter}");

    await waitFor(async () => expect(await puts(fetch)).toEqual([{ path: "/api/notes/Work/Drafts/Untitled.md", body: { content: "---\ntype: meeting\n---\n# \n\nAttendees:\n" } }]));
    await waitFor(() => expect(useEditor.getState().panes.left).toMatchObject({ path: "/Work/Drafts/Untitled.md", mode: "write" }));
    expect(screen.queryByRole("dialog", { name: "New note from template" })).not.toBeInTheDocument();
  });
});

describe("a folder's default template", () => {
  it("fills every new note made in that folder", async () => {
    const fetch = api();
    await openDrawer();
    await menuOf("Meetings");
    await userEvent.click(screen.getByRole("menuitem", { name: "New note here" }));

    await waitFor(async () => expect(await puts(fetch)).toEqual([{ path: "/api/notes/Work/Meetings/Untitled.md", body: { content: "# \n\nAgenda:\n" } }]));
  });

  it("leaves a folder without one as before: a heading alone", async () => {
    const fetch = api();
    await openDrawer();
    await menuOf("Drafts");
    await userEvent.click(screen.getByRole("menuitem", { name: "New note here" }));

    await waitFor(async () => expect(await puts(fetch)).toEqual([{ path: "/api/notes/Work/Drafts/Untitled.md", body: { content: "# " } }]));
  });
});
