// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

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

const FILE = "/Home Nextcloud/Writing/Plan.md";

const drive = (over: Record<string, unknown>) => ({
  address: "https://cloud.example.org/remote.php/dav/files/ada/",
  username: "ada",
  passwordEnd: "x7Qe",
  picks: ["/Writing", "/Photos"],
  indexed: 312,
  indexBytes: 9_360_000,
  status: "ok",
  signedInWithNextcloud: false,
  missing: [],
  indexing: null,
  writing: { available: true, allowed: false, checkedAt: null, failed: null, left: [] },
  agentsRead: false,
  ...over,
});

const tree = {
  damaged: 0,
  root: {
    name: "Home Nextcloud",
    path: "/Home Nextcloud",
    notes: [],
    folders: [{ name: "Writing", path: "/Home Nextcloud/Writing", folders: [], notes: [{ name: "Plan.md", path: FILE, size: 60, kind: "note", mediaType: "text/markdown" }] }],
  },
};

async function openDrawer(view: Record<string, unknown>) {
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Home Nextcloud", notes: 1, canWrite: true, level: "owner", kind: "webdav" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/drives/Home%20Nextcloud/settings": () => json(200, drive(view)),
    "GET /api/vaults/Home%20Nextcloud/tree": () => json(200, tree),
    [`GET /api/notes${encodeURI(FILE)}`]: () => json(200, { path: FILE, content: "# Plan\n", version: "etag-1", lastWriter: "", lastWriteAt: "2026-12-13T10:00:00Z", current: true }),
    [`GET /api/links${encodeURI(FILE)}`]: () => json(200, []),
    [`GET /api/backlinks${encodeURI(FILE)}`]: () => json(200, []),
    "GET /api/changes": () => json(200, []),
  });
  renderApp("/notes/Home Nextcloud/Writing/Plan.md");
  await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
  return screen.findByRole("dialog", { name: "File tree" });
}

describe("a drive's tree (WebDAV drives design §5, §6.1)", () => {
  it("Tree_shows_index_progress_and_status", async () => {
    const drawer = await openDrawer({ indexing: { done: 312, total: 1204 }, missing: ["/Photos"], status: "unauthorised" });

    // The tree is the listing's; the drive's gear leads to its settings.
    expect(await within(drawer).findByRole("button", { name: /^Plan/ })).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Drive settings" })).toBeInTheDocument();
    expect(await within(drawer).findByText("Indexing 312 of 1,204")).toBeInTheDocument();
    expect(within(drawer).getByText("The folder /Photos isn't on the server any more.")).toBeInTheDocument();
    expect(within(drawer).getByText("The server refused the password. Replace it in the drive's settings.")).toBeInTheDocument();
    // Nothing of a vault's own views: a drive has no calendar, tasks or board.
    expect(within(drawer).queryByRole("button", { name: /Calendar/ })).toBeNull();
    expect(within(drawer).queryByRole("button", { name: "New folder" })).toBeNull();
  });

  it("offers no export: a drive's files are on its server (§7)", async () => {
    const drawer = await openDrawer({});
    await userEvent.click(await within(drawer).findByRole("button", { name: "Actions for Home Nextcloud" }));
    const items = screen.getAllByRole("menuitem").map((item) => item.textContent ?? "");
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((item) => item.includes("Export as ZIP"))).toBe(false);
  });

  it("says when indexing stopped at her storage limit", async () => {
    const drawer = await openDrawer({ status: "out-of-space" });
    expect(await within(drawer).findByText("Index stopped: out of space")).toBeInTheDocument();
    expect(within(drawer).queryByText(/^Indexing/)).toBeNull();
  });

  it("says when this month's budget paused indexing", async () => {
    const drawer = await openDrawer({ status: "paused" });
    expect(await within(drawer).findByText("Index paused: this month's budget is used up")).toBeInTheDocument();
  });
});
