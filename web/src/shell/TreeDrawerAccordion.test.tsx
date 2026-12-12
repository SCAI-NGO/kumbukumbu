// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const note = (path: string) => ({
  name: path.split("/").at(-1)!,
  path,
  size: 10,
  kind: "note",
  mediaType: "text/markdown",
});

function api() {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 1, embeddings: "internal" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () =>
      json(200, {
        damaged: 0,
        root: {
          name: "Work",
          path: "/Work",
          folders: [],
          notes: [note("/Work/inbox.md")],
        },
      }),
    "GET /api/vaults/Work/publications": () => json(200, { publications: [], unpublishable: [] }),
    "GET /api/calendar/whats-on": () =>
      json(200, {
        items: [],
        count: 2,
        overdue: true,
        vaults: [{ vault: "Work", count: 2, overdue: true }],
        couldntRead: 0,
        couldntReadVaults: [],
        today: "2026-11-13",
      }),
    "GET /api/notes/*": (r) =>
      json(200, {
        path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)),
        content: "Text.",
        version: "v1",
        lastWriter: "ada",
        lastWriteAt: "2026-10-25T09:00:00Z",
      }),
    "GET /api/version/*": (r) =>
      json(200, {
        path: decodeURIComponent(new URL(r.url).pathname.slice("/api/version".length)),
        version: "v1",
        lastWriter: "ada",
        lastWriteAt: "2026-10-25T09:00:00Z",
      }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
  });
}

const drawer = () => screen.getByRole("dialog", { name: "File tree" });
const header = (name: string) => within(drawer()).getByRole("button", { name: new RegExp(`^${name}`) });

async function openDrawer() {
  renderApp("/notes/Work/inbox.md");
  await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
  await within(drawer()).findByRole("button", { name: /^inbox/ });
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

describe("the drawer's sections", () => {
  it("opens on Files, with the vault's tools above and the bottom row below always there", async () => {
    vi.stubGlobal("fetch", api());
    await openDrawer();
    expect(header("Files")).toHaveAttribute("aria-expanded", "true");
    expect(header("Calendar & tasks")).toHaveAttribute("aria-expanded", "false");
    expect(header("Me & settings")).toHaveAttribute("aria-expanded", "false");
    expect(within(drawer()).queryByRole("button", { name: "Calendar" })).toBeNull();
    expect(within(drawer()).queryByRole("link", { name: /^What's on/ })).toBeNull();
    expect(within(drawer()).getByRole("button", { name: "New note" })).toBeVisible();
    for (const name of ["Help", "Console", "Sign out"]) expect(within(drawer()).getByText(name)).toBeVisible();
  });

  it("keeps one section open at a time", async () => {
    vi.stubGlobal("fetch", api());
    await openDrawer();
    await userEvent.click(header("Calendar & tasks"));
    expect(header("Calendar & tasks")).toHaveAttribute("aria-expanded", "true");
    expect(header("Files")).toHaveAttribute("aria-expanded", "false");
    expect(within(drawer()).getByRole("button", { name: "Calendar" })).toBeVisible();
    expect(within(drawer()).queryByRole("button", { name: /^inbox/ })).toBeNull();

    await userEvent.click(header("Me & settings"));
    expect(header("Calendar & tasks")).toHaveAttribute("aria-expanded", "false");
    expect(within(drawer()).getByRole("link", { name: /^What's on/ })).toBeVisible();
    expect(within(drawer()).getByRole("link", { name: "Settings …" })).toBeVisible();

    await userEvent.click(header("Me & settings"));
    expect(header("Me & settings")).toHaveAttribute("aria-expanded", "false");
    expect(header("Files")).toHaveAttribute("aria-expanded", "false");
  });

  it("shows What's on's count on Me & settings while it is closed", async () => {
    vi.stubGlobal("fetch", api());
    await openDrawer();
    await waitFor(() => expect(within(header("Me & settings")).getByText("2 on, some overdue")).toBeInTheDocument());
    await userEvent.click(header("Me & settings"));
    expect(within(header("Me & settings")).queryByText("2 on, some overdue")).toBeNull();
  });

  it("opens Files again for a search", async () => {
    vi.stubGlobal("fetch", api());
    await openDrawer();
    await userEvent.click(header("Calendar & tasks"));
    await userEvent.click(within(drawer()).getByRole("button", { name: "Find in this vault" }));
    expect(header("Files")).toHaveAttribute("aria-expanded", "true");
  });

  it("starts on Files again the next time the drawer opens", async () => {
    vi.stubGlobal("fetch", api());
    await openDrawer();
    await userEvent.click(header("Me & settings"));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    expect(header("Files")).toHaveAttribute("aria-expanded", "true");
  });
});
