// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useFileClipboard } from "../state/fileClipboard";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
  useFileClipboard.setState({ item: null });
});

const note = (path: string) => ({ name: path.split("/").at(-1)!, path, size: 10 });
const tree = {
  damaged: 0,
  root: { name: "Work", path: "/Work", folders: [{ name: "archive", path: "/Work/archive", folders: [], notes: [] }], notes: [note("/Work/inbox.md")] },
};

function api() {
  const copies: unknown[] = [];
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 1, canWrite: true, level: "owner" }]),
    "GET /api/vaults/Work/tree": () => json(200, tree),
    "GET /api/notes/*": () => json(200, { path: "/Work/inbox.md", content: "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "POST /api/copy": async (r) => {
      copies.push(await r.json());
      return json(200, { message: "copied /Work/inbox.md to /Work/archive/inbox.md", path: "/Work/archive/inbox.md", version: "v1" });
    },
  });
  return copies;
}

describe("Copy and Paste in the tree", () => {
  it("copies a note from its menu and pastes it into a folder from the folder's menu", async () => {
    const copies = api();
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = screen.getByRole("dialog", { name: "File tree" });

    // Nothing to paste yet: the folder's menu doesn't offer it.
    await userEvent.click(await within(drawer).findByRole("button", { name: "Actions for archive" }));
    expect(screen.queryByRole("menuitem", { name: /Paste/ })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await userEvent.click(within(drawer).getByRole("button", { name: "Actions for inbox" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy" }));
    expect(await within(drawer).findByText("“inbox” copied. Paste it from the ⋯ menu of a folder or of a vault.")).toBeInTheDocument();

    await userEvent.click(within(drawer).getByRole("button", { name: "Actions for archive" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Paste “inbox” here" }));

    expect(await within(drawer).findByText("Pasted as “inbox”.")).toBeInTheDocument();
    expect(copies).toEqual([{ from: "/Work/inbox.md", to: "/Work/archive/", freeName: true }]);
  });
});
