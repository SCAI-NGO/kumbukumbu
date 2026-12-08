// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  useSession.getState().reset();
  useEditor.getState().reset();
});

type Marks = { notForAiMine?: boolean; notForAiOwner?: boolean };

/**
 * The server: `/Work/inbox.md` with the note's Not for AI marks `note`, in a vault that is the caller's own (`level`
 * owner) or shared with her; `puts` records what `PUT /api/protection` was sent.
 */
function server({ note = {} as Marks, level = "owner" } = {}) {
  const puts: unknown[] = [];
  const shared = level === "owner" ? {} : { owner: "Ada", ownerUsername: "ada", membership: "m1", shared: true };
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ id: "v1", name: "Work", notes: 1, embeddings: "internal", pending: false, canWrite: level !== "read", level, readOnlyMine: false, readOnlyOwner: false, ...shared }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () =>
      json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10, ...note }] } }),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
    "GET /api/notes/Work/inbox.md": () =>
      json(200, { path: "/Work/inbox.md", content: "# inbox\n\nText.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", current: true, readOnlyMine: false, readOnlyOwner: false, notForAiMine: false, notForAiOwner: false, ...note }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "PUT /api/protection": async (r) => {
      const body = (await r.json()) as { path: string; notForAi: boolean };
      puts.push(body);
      return json(200, { path: body.path, readOnlyMine: false, readOnlyOwner: false, notForAiMine: body.notForAi, notForAiOwner: false });
    },
  });
  return puts;
}

async function openMenu() {
  await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
  return screen.findByRole("menuitemcheckbox", { name: "Not for AI" });
}

describe("Not for AI on files in the web app (ADR 0148)", () => {
  it("sets_her_own_mark_from_the_note_menu_and_says_what_it_does", async () => {
    const puts = server();
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    const toggle = await openMenu();
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(toggle).toHaveAttribute("title", "Hide from agents: they neither see nor change it");
    await userEvent.click(toggle);
    await waitFor(() => expect(puts).toEqual([{ path: "/Work/inbox.md", notForAi: true }]));
  });

  it("leaves_the_note_writable_for_her", async () => {
    server({ note: { notForAiMine: true } });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    const toggle = await openMenu();
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(toggle).toBeEnabled();
    // The owner's own mark hides it from every agent.
    expect(toggle).toHaveAttribute("title", "Not for AI, by you: hidden from every agent");
    expect(within(screen.getByRole("menu")).getByRole("menuitem", { name: /^Move to trash/ })).toBeEnabled();
  });

  it("shows_the_owners_mark_to_a_member_on_and_locked", async () => {
    server({ note: { notForAiOwner: true }, level: "write" });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    const toggle = await openMenu();
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute("title", "Not for AI, by its owner: hidden from every agent");
  });

  it("tells_a_member_her_mark_hides_it_from_her_agents", async () => {
    server({ note: { notForAiMine: true }, level: "write" });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    expect(await openMenu()).toHaveAttribute("title", "Not for AI, by you: hidden from your agents");
  });

  it("marks_a_hidden_file_in_the_tree", async () => {
    server({ note: { notForAiMine: true } });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = await screen.findByRole("dialog", { name: "File tree" });
    const row = await within(drawer).findByRole("button", { name: /^inbox/ });
    expect(within(row).getByTitle("Not for AI")).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole("button", { name: "Actions for inbox" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: "Not for AI" })).toHaveAttribute("aria-checked", "true");
  });
});
