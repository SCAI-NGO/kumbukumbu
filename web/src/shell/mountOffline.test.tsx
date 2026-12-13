// SPDX-License-Identifier: AGPL-3.0-or-later
// A mount vault offline (mount vaults design §7.7): the copy doesn't write it, so moves and renames wait for a connection.
import "fake-indexeddb/auto";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { offlineCopy } from "../offline/testCopy";
import { setOfflineWrites } from "../offline/writing";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  setOfflineWrites(null);
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

it("offers neither Write nor Rename or move for her own note in a kept Wikipedia vault, which the copy doesn't write", async () => {
  const copy = await offlineCopy();
  // The server lists a mount vault to the copy without writes; the list read before going offline says she owns it.
  expect(copy.vaults.Team!.canWrite).toBe(false);
  setOfflineWrites({ vaultFor: (path) => (path.split("/")[1] === "Wiki" ? { mirror: copy.vaults.Team!, inVault: path.split("/").slice(2).join("/") } : null), written: () => {} });
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Wiki", notes: 1, canWrite: true, level: "owner", kind: "wikipedia" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Wiki/tree": () => json(200, { damaged: 0, root: { name: "Wiki", path: "/Wiki", folders: [], notes: [{ name: "Mine.md", path: "/Wiki/Mine.md", size: 7, kind: "note", mediaType: "text/markdown" }] } }),
    "GET /api/notes/*": () => json(200, { path: "/Wiki/Mine.md", content: "# Mine\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-03T10:12:00Z", current: true }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/vaults/Wiki/calendar/entry": () => json(200, { entry: null, couldntRead: null, canWrite: true }),
  });
  renderApp("/notes/Wiki/Mine.md");
  await screen.findByRole("heading", { name: "Mine" });

  await waitFor(() => expect(screen.getByRole("button", { name: "Write" })).toBeDisabled());
  await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
  await screen.findByRole("menu");
  expect(screen.queryByRole("menuitem", { name: "Rename or move…" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Move to trash" })).toBeNull();
});
