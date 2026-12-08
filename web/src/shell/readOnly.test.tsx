// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { levelOf, markSentence, marksOf, refusalOf, roleOf, type VaultView } from "../api/notes";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  useSession.getState().reset();
  useEditor.getState().reset();
});

type Marks = { readOnlyMine?: boolean; readOnlyOwner?: boolean };

/**
 * The server: `/Work/inbox.md` with the note's marks `note` and the vault's `vault`, in a vault that is the caller's own
 * (`level` owner) or shared with her; `puts` records what `PUT /api/protection` was sent.
 */
function server({ note = {} as Marks, vault = {} as Marks, level = "owner" } = {}) {
  const puts: unknown[] = [];
  const shared = level === "owner" ? {} : { owner: "Ada", ownerUsername: "ada", membership: "m1", shared: true };
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ id: "v1", name: "Work", notes: 1, embeddings: "internal", pending: false, canWrite: level !== "read", level, readOnlyMine: false, readOnlyOwner: false, ...shared, ...vault }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () =>
      json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10, ...note }] } }),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
    "GET /api/notes/Work/inbox.md": () =>
      json(200, { path: "/Work/inbox.md", content: "# inbox\n\nText.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", current: true, readOnlyMine: false, readOnlyOwner: false, ...note }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "PUT /api/protection": async (r) => {
      const body = (await r.json()) as { path: string; readOnly: boolean };
      puts.push(body);
      return json(200, { path: body.path, readOnlyMine: body.readOnly, readOnlyOwner: false });
    },
  });
  return puts;
}

async function openMenu() {
  await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
  return screen.findByRole("menuitemcheckbox", { name: "Read-only" });
}

describe("read-only marks in the web app (ADR 0147)", () => {
  it("opens_a_note_she_marked_in_read_mode_with_its_writes_disabled", async () => {
    server({ note: { readOnlyMine: true } });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    const toggle = await openMenu();
    expect(toggle).toHaveAttribute("aria-checked", "true");
    // Hers to clear.
    expect(toggle).toBeEnabled();
    const menu = screen.getByRole("menu");
    for (const name of ["Rename or move…", "Move to trash"]) {
      const item = within(menu).getByRole("menuitem", { name });
      expect(item).toBeDisabled();
      expect(item).toHaveAttribute("title", "Read-only, by you");
    }
    // Nothing that writes the note is offered beside them.
    expect(within(menu).queryByRole("menuitem", { name: "Add to calendar…" })).toBeNull();
    expect(useEditor.getState().mode).toBe("read");
  });

  it("marks_a_marked_file_in_the_tree_with_a_lock_and_disables_its_writes", async () => {
    server({ note: { readOnlyMine: true } });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = await screen.findByRole("dialog", { name: "File tree" });
    const row = await within(drawer).findByRole("button", { name: /^inbox/ });
    expect(within(row).getByTitle("Read-only")).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole("button", { name: "Actions for inbox" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: "Read-only" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("menuitem", { name: /^Move to trash/ })).toBeDisabled();
  });

  it("sets_her_own_mark_from_the_note_menu", async () => {
    const puts = server();
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    const toggle = await openMenu();
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await userEvent.click(toggle);
    await waitFor(() => expect(puts).toEqual([{ path: "/Work/inbox.md", readOnly: true }]));
  });

  it("shows_the_owners_mark_to_a_member_on_and_locked", async () => {
    server({ note: { readOnlyOwner: true }, level: "write" });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    const toggle = await openMenu();
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute("title", "Read-only, by its owner");
  });
});

describe("the marks' rules", () => {
  const vault = (more: Partial<VaultView>) => ({ id: "v1", name: "Work", notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", shared: false, providerChanged: false, ownerInactive: false, discreet: false, queued: 0, readOnlyMine: false, readOnlyOwner: false, ...more }) as VaultView;

  it("reads_a_marked_vault_for_writing_while_the_owner_keeps_her_role", () => {
    const marked = vault({ readOnlyMine: true });
    expect(levelOf(marked)).toBe("read");
    expect(roleOf(marked)).toBe("owner");
    expect(refusalOf(marked, "/Work/a.md")).toBe("Work is read-only, by you");
    expect(refusalOf(vault({ level: "write", owner: "Ada", readOnlyOwner: true }), "/Work/a.md")).toBe("Work is read-only, by its owner");
    expect(refusalOf(vault({}), "/Work/a.md")).toBeNull();
  });

  it("says_her_own_mark_first_as_the_one_she_can_clear", () => {
    expect(markSentence(marksOf(vault({ readOnlyOwner: true }), { readOnlyMine: true }), "Work")).toBe("Read-only, by you");
    expect(markSentence(marksOf(vault({}), { readOnlyOwner: true }), "Work")).toBe("Read-only, by its owner");
    expect(markSentence(marksOf(vault({ readOnlyOwner: true }), {}), "Work")).toBe("Work is read-only, by its owner");
  });
});
