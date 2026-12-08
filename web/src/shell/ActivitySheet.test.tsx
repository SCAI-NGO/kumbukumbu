// SPDX-License-Identifier: AGPL-3.0-or-later
import { menuText } from "../test/menu";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const INBOX = "/Work/inbox.md";
const tree = { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: INBOX, size: 10 }] } };
const noteView = { path: INBOX, content: "# Inbox\n", version: "i1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z", current: true };

type File = { path: string; kind: string; fileKind?: string; from?: string | null; to?: string | null; version?: string | null; before?: string | null; beforeLost?: boolean; trashed?: boolean };
const file = (f: File) => ({ from: null, to: null, version: "v2", before: "v1", beforeLost: false, trashed: false, fileKind: "note", ...f });
const row = (writer: string, writerKind: string | null, files: File[], to = "2026-10-26T09:10:00Z", from = "2026-10-26T09:00:00Z", restore = false) => ({
  id: `${writer}-${to}`,
  key: `c:${writer}-${to}`,
  restore,
  writer,
  writerKind,
  from,
  to,
  files: files.map(file),
});

function api(activity: (r: Request) => Response, extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 1, embeddings: "internal" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, tree),
    "GET /api/notes/Work/inbox.md": () => json(200, noteView),
    "GET /api/version/Work/inbox.md": () => json(200, { path: INBOX, version: "i1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/vaults/Work/activity": activity,
    ...extra,
  });
}

/** The History hub at its Activity tab (UX package spec §4), over the note. */
async function openActivity() {
  renderApp(["/notes/Work/inbox.md", "/history/Work/activity"]);
  return screen.findByRole("dialog", { name: /History · Work/ });
}

const rowsOf = async (dialog: HTMLElement) => within(await within(dialog).findByRole("list", { name: "Changes" })).getAllByRole("listitem");

describe("the vault's activity", () => {
  it("is a tab of the History hub, no longer in the vault menu", async () => {
    api(() => json(200, { rows: [], more: false }));
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Work" }));
    const items = screen.getAllByRole("menuitem").map(menuText);
    expect(items).toContain("Trash");
    expect(items).not.toContain("Activity");
    expect(items).not.toContain("Checkpoints");
  });

  it("lists_rows_with_writer_and_counts", async () => {
    api(() =>
      json(200, {
        rows: [row("liz", "agent", [{ path: "/Work/plan.md", kind: "changed" }, { path: "/Work/idea.md", kind: "added", before: null }])],
        more: false,
      }),
    );
    const dialog = await openActivity();

    const [first] = await rowsOf(dialog);
    expect(first).toHaveTextContent("Agent liz");
    expect(first).toHaveTextContent("1 changed · 1 added");
    expect(first).not.toHaveTextContent("renamed");
  });

  it("says_you_in_obsidian_for_a_device_row", async () => {
    api(() =>
      json(200, {
        rows: [row("Work – Obsidian My Obsidian Laptop", "device", [{ path: "/Work/plan.md", kind: "changed" }]), row("ada", "self", [{ path: "/Work/a.md", kind: "changed" }], "2026-10-25T09:00:00Z", "2026-10-25T09:00:00Z")],
        more: false,
      }),
    );
    const dialog = await openActivity();

    const [device, own] = await rowsOf(dialog);
    expect(device).toHaveTextContent("You in Obsidian (My Obsidian Laptop)");
    expect(own).toHaveTextContent(/^You/);
  });

  it("takes you from the server's kind, not the name: another user and an agent named as the user are not you", async () => {
    api(() =>
      json(200, {
        rows: [
          row("another user", "user", [{ path: "/Work/plan.md", kind: "changed" }]),
          row("ada", "agent", [{ path: "/Work/a.md", kind: "changed" }], "2026-10-25T09:00:00Z", "2026-10-25T09:00:00Z"),
        ],
        more: false,
      }),
    );
    const dialog = await openActivity();

    const [other, agent] = await rowsOf(dialog);
    expect(other).toHaveTextContent(/^another user/);
    expect(agent).toHaveTextContent(/^Agent ada/);
  });

  it("words an agent by whose it is, for the writers without a name", async () => {
    api(() =>
      json(200, {
        rows: [
          row("a former member", "agent", [{ path: "/Work/a.md", kind: "changed" }]),
          row("another user", "agent", [{ path: "/Work/b.md", kind: "changed" }], "2026-10-25T09:00:00Z", "2026-10-25T09:00:00Z"),
          row('"Alice"\'s agent', "agent", [{ path: "/Work/c.md", kind: "changed" }], "2026-10-24T09:00:00Z", "2026-10-24T09:00:00Z"),
        ],
        more: false,
      }),
    );
    const dialog = await openActivity();

    const [former, other, owners] = await rowsOf(dialog);
    expect(former).toHaveTextContent(/^Agent of a former member/);
    expect(other).toHaveTextContent(/^Agent of another user/);
    expect(owners).toHaveTextContent(/^"Alice"'s agent/);
  });

  it("expands_a_row_into_its_files", async () => {
    api(() =>
      json(200, {
        rows: [row("liz", "agent", [{ path: "/Work/plan.md", kind: "renamed", from: "/Work/old.md" }, { path: "/Work/gone.md", kind: "deleted", version: null, trashed: true }])],
        more: false,
      }),
    );
    const dialog = await openActivity();

    const [first] = await rowsOf(dialog);
    await userEvent.click(within(first).getByRole("button", { expanded: false }));

    const files = within(first).getByRole("list", { name: "Files" });
    expect(files).toHaveTextContent("old.md → plan.md");
    expect(files).toHaveTextContent("renamed");
    expect(files).toHaveTextContent("deleted");
  });

  it("shows_no_changes_yet_for_an_empty_vault", async () => {
    api(() => json(200, { rows: [], more: false }));
    const dialog = await openActivity();

    expect(await within(dialog).findByText("No changes yet.")).toBeInTheDocument();
  });

  it("loads_more_with_before", async () => {
    const fetch = api((r) =>
      new URL(r.url).searchParams.get("before")
        ? json(200, { rows: [row("ada", "self", [{ path: "/Work/old.md", kind: "added", before: null }], "2026-10-20T09:00:00Z", "2026-10-20T09:00:00Z")], more: false })
        : json(200, { rows: [row("liz", "agent", [{ path: "/Work/plan.md", kind: "changed" }], "2026-10-26T09:10:00Z")], more: true }),
    );
    const dialog = await openActivity();
    await rowsOf(dialog);

    await userEvent.click(within(dialog).getByRole("button", { name: "Load more" }));

    expect(await within(dialog).findByText("You")).toBeInTheDocument();
    const asked = fetch.mock.calls.map(([r]) => new URL((r as Request).url)).filter((u) => u.pathname === "/api/vaults/Work/activity");
    expect(asked.at(-1)!.searchParams.get("before")).toBe("2026-10-26T09:10:00Z");
    expect(asked.at(-1)!.searchParams.get("key")).toBe("c:liz-2026-10-26T09:10:00Z");
    expect(within(dialog).queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("shows_the_limit_line", async () => {
    api(() => json(200, { rows: [row("liz", "agent", [{ path: "/Work/plan.md", kind: "changed" }])], more: false }));
    const dialog = await openActivity();

    expect(await within(dialog).findByText("Older changes may be incomplete: Kumbu² keeps the last 10 versions of each note and file.")).toBeInTheDocument();
  });

  it("opens a file's comparison and goes back to the list", async () => {
    api(() => json(200, { rows: [row("liz", "agent", [{ path: "/Work/plan.md", kind: "changed" }])], more: false }), {
      "GET /api/notes/Work/plan.md": (r) => {
        const v = new URL(r.url).searchParams.get("version");
        return json(200, { path: "/Work/plan.md", content: v === "v1" ? "one\n" : "two\n", version: v ?? "v2", lastWriter: "liz", lastWriteAt: "2026-10-26T09:10:00Z", current: v !== "v1" });
      },
    });
    const dialog = await openActivity();
    const [first] = await rowsOf(dialog);
    await userEvent.click(within(first).getByRole("button", { expanded: false }));
    await userEvent.click(within(first).getByRole("button", { name: /plan\.md/ }));

    const compare = await screen.findByRole("region", { name: "plan.md" });
    expect(await within(compare).findByText("one")).toBeInTheDocument();
    await userEvent.click(within(compare).getByRole("button", { name: "All changes" }));
    expect(await within(dialog).findByRole("list", { name: "Changes" })).toBeInTheDocument();
  });

  it("says a deleted note was deleted and opens the trash", async () => {
    api(() => json(200, { rows: [row("liz", "agent", [{ path: "/Work/gone.md", kind: "deleted", version: null, trashed: true }])], more: false }), {
      "GET /api/vaults/Work/trash": () => json(200, { retentionDays: 30, notes: [] }),
    });
    const dialog = await openActivity();
    const [first] = await rowsOf(dialog);
    await userEvent.click(within(first).getByRole("button", { expanded: false }));
    await userEvent.click(within(first).getByRole("button", { name: /gone\.md/ }));

    const compare = await screen.findByRole("region", { name: "gone.md" });
    expect(within(compare).getByText("Deleted in this change")).toBeInTheDocument();
    await userEvent.click(within(compare).getByRole("button", { name: "Open the trash" }));
    expect(await screen.findByRole("dialog", { name: /History · Work/ })).toBeInTheDocument();
  });

  it("shows a rename as it was, also when the note moved on since", async () => {
    api(() => json(200, { rows: [row("liz", "agent", [{ path: "/Work/final.md", kind: "renamed", from: "/Work/old.md", to: "/Work/plan.md" }])], more: false }));
    const dialog = await openActivity();
    const [first] = await rowsOf(dialog);
    await userEvent.click(within(first).getByRole("button", { expanded: false }));

    expect(within(first).getByRole("list", { name: "Files" })).toHaveTextContent("old.md → plan.md");
  });

  it("marks a restore", async () => {
    api(() => json(200, { rows: [row("ada", "self", [{ path: "/Work/plan.md", kind: "changed" }], undefined, undefined, true)], more: false }));
    const dialog = await openActivity();

    const [first] = await rowsOf(dialog);
    expect(first).toHaveTextContent("You · restore");
  });

  it("activity opens an image in the lightbox", async () => {
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = vi.fn(() => "blob:file");
    URL.revokeObjectURL = vi.fn();
    try {
      const versions: (string | null)[] = [];
      api(() => json(200, { rows: [row("liz", "agent", [{ path: "/Work/shots/shot.png", kind: "renamed", from: "/Work/shot.png", fileKind: "image" }])], more: false }), {
        "GET /api/files/Work/shots/shot.png": (r) => {
          versions.push(new URL(r.url).searchParams.get("version"));
          return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { "Content-Type": "image/png" } });
        },
        "GET /api/history/Work/shots/shot.png": () => json(200, []),
      });
      const dialog = await openActivity();
      const [first] = await rowsOf(dialog);
      await userEvent.click(within(first).getByRole("button", { expanded: false }));
      const entry = within(within(first).getByRole("list", { name: "Files" })).getByRole("listitem");
      expect(entry).toHaveAttribute("data-file-kind", "image");
      await userEvent.click(within(entry).getByRole("button", { name: /shot\.png/ }));

      // The lightbox, at the version the change left: never a note's route.
      expect(await screen.findByRole("dialog", { name: "shot.png" })).toBeInTheDocument();
      expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual(["shot.png"]);
      expect(await screen.findByRole("img", { name: "shot.png" })).toHaveAttribute("src", "blob:file");
      expect(versions).toEqual(["v2"]);
      expect(screen.getByText("Earlier version · read only")).toBeInTheDocument();
    } finally {
      cleanup();
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    }
  });

  it("opens today's lightbox when the change left the file as it is now", async () => {
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = vi.fn(() => "blob:file");
    URL.revokeObjectURL = vi.fn();
    try {
      const shot = "/Work/shot.png";
      api(() => json(200, { rows: [row("liz", "agent", [{ path: shot, kind: "changed", fileKind: "image" }])], more: false }), {
        "GET /api/files/Work/shot.png": () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { "Content-Type": "image/png" } }),
        "GET /api/version/Work/shot.png": () =>
          json(200, { path: shot, version: "v2", lastWriter: "liz", lastWriteAt: "2026-10-26T09:10:00Z", kind: "image", mediaType: "image/png", size: 10, width: 4, height: 3 }),
      });
      const dialog = await openActivity();
      const [first] = await rowsOf(dialog);
      await userEvent.click(within(first).getByRole("button", { expanded: false }));
      await userEvent.click(within(first).getByRole("button", { name: /shot\.png/ }));

      expect(await screen.findByRole("dialog", { name: "shot.png" })).toBeInTheDocument();
      expect(screen.queryByText(/read only/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    } finally {
      cleanup();
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    }
  });

  it("the activity shows a made folder as the folder, not a button", async () => {
    api(() =>
      json(200, {
        rows: [
          row("ada", "self", [
            { path: "/Work/Drafts/.vaultkeep", kind: "added", fileKind: "folder", before: null },
            { path: "/Work/Old/.vaultkeep", kind: "deleted", fileKind: "folder", version: null },
            { path: "/Work/New/.vaultkeep", kind: "renamed", fileKind: "folder", from: "/Work/Old/.vaultkeep", to: "/Work/New/.vaultkeep" },
          ]),
        ],
        more: false,
      }),
    );
    const dialog = await openActivity();

    const [first] = await rowsOf(dialog);
    expect(first).toHaveTextContent("3 folders");
    await userEvent.click(within(first).getByRole("button", { expanded: false }));

    const files = within(within(first).getByRole("list", { name: "Files" })).getAllByRole("listitem");
    expect(files).toHaveLength(3);
    expect(files[0]).toHaveTextContent("Drafts/");
    expect(files[0]).toHaveTextContent("made");
    expect(files[1]).toHaveTextContent("Old/");
    expect(files[1]).toHaveTextContent("removed");
    expect(files[2]).toHaveTextContent("Old/ → New/");
    expect(files[2]).toHaveTextContent("moved");
    for (const f of files) {
      expect(f).not.toHaveTextContent(".vaultkeep");
      expect(within(f).queryByRole("button")).not.toBeInTheDocument();
    }
  });

  it("counts folders apart from notes", async () => {
    api(() => json(200, { rows: [row("ada", "self", [{ path: "/Work/A/.vaultkeep", kind: "added", fileKind: "folder", before: null }, { path: "/Work/B/.vaultkeep", kind: "added", fileKind: "folder", before: null }])], more: false }));
    const dialog = await openActivity();
    expect((await rowsOf(dialog))[0]).toHaveTextContent("2 folders");
  });

  it("counts a restored file", async () => {
    api(() => json(200, { rows: [row("ada", "self", [{ path: INBOX, kind: "restored", version: "v1", before: "v1" }, { path: "/Work/b.md", kind: "changed" }])], more: false }));
    const dialog = await openActivity();
    expect((await rowsOf(dialog))[0]).toHaveTextContent("1 changed · 1 restored");
  });

  describe("sharing events", () => {
    const event = (kind: string, at: string, text: string) => ({ kind, at, text, role: null, vault: "Work" });

    it("shows a sharing event among the rows, in time order", async () => {
      api(() =>
        json(200, {
          rows: [
            row("liz", "agent", [{ path: "/Work/plan.md", kind: "changed" }], "2026-10-26T09:10:00Z"),
            row("ada", "self", [{ path: "/Work/a.md", kind: "changed" }], "2026-10-24T09:10:00Z", "2026-10-24T09:00:00Z"),
          ],
          more: false,
          events: [event("exported", "2026-10-25T12:00:00Z", "Bob exported Work.")],
        }),
      );
      const dialog = await openActivity();

      const items = await rowsOf(dialog);
      expect(items).toHaveLength(3);
      expect(items[0]).toHaveTextContent("Agent liz");
      expect(items[1]).toHaveTextContent("Bob exported Work.");
      expect(items[1]).toHaveTextContent("25 Oct 2026");
      expect(items[2]).toHaveTextContent("You");
      expect(within(items[1]).queryByRole("button")).not.toBeInTheDocument();
      expect(within(items[1]).queryByText(/compare/i)).not.toBeInTheDocument();
    });

    it("shows the server's sentence as it is", async () => {
      const text = "Alice changed your role in Gartenarbeit to write.";
      api(() => json(200, { rows: [], more: false, events: [event("role-changed", "2026-10-25T12:00:00Z", text)] }));
      const dialog = await openActivity();

      expect(await within(dialog).findByText(text)).toBeInTheDocument();
      expect(within(dialog).queryByText("No changes yet.")).not.toBeInTheDocument();
    });

    it("pages through events with the rows", async () => {
      api((r) =>
        new URL(r.url).searchParams.get("before")
          ? json(200, {
              rows: [row("ada", "self", [{ path: "/Work/old.md", kind: "added", before: null }], "2026-10-20T09:00:00Z", "2026-10-20T09:00:00Z")],
              more: false,
              events: [event("invited", "2026-10-22T08:00:00Z", "Alice invited Carol."), event("joined", "2026-10-19T08:00:00Z", "Carol joined Work.")],
            })
          : json(200, {
              rows: [row("liz", "agent", [{ path: "/Work/plan.md", kind: "changed" }], "2026-10-26T09:10:00Z")],
              more: true,
              events: [event("exported", "2026-10-27T08:00:00Z", "Bob exported Work.")],
            }),
      );
      const dialog = await openActivity();
      expect(await rowsOf(dialog)).toHaveLength(2);

      await userEvent.click(within(dialog).getByRole("button", { name: "Load more" }));

      await within(dialog).findByText("Carol joined Work.");
      const items = await rowsOf(dialog);
      expect(items.map((i) => /Bob exported|Agent liz|Alice invited|You|Carol joined/.exec(i.textContent ?? "")?.[0])).toEqual([
        "Bob exported",
        "Agent liz",
        "Alice invited",
        "You",
        "Carol joined",
      ]);
    });

    it("shows no event section where there are none", async () => {
      api(() => json(200, { rows: [row("liz", "agent", [{ path: "/Work/plan.md", kind: "changed" }])], more: false }));
      const dialog = await openActivity();

      expect(await rowsOf(dialog)).toHaveLength(1);
      expect(within(dialog).getAllByRole("list")).toHaveLength(1);
      expect(within(dialog).queryByText(/sharing|shared/i)).not.toBeInTheDocument();
    });
  });
});

describe("reverting a changeset", () => {
  const agentRow = row("liz", "agent", [
    { path: "/Work/plan.md", kind: "changed" },
    { path: "/Work/idea.md", kind: "added", before: null },
  ]);
  const preview = {
    changes: [
      { kind: "back", path: "/Work/plan.md", from: null, fileKind: "note" },
      { kind: "trash", path: "/Work/idea.md", from: null, fileKind: "note" },
    ],
    skipped: [{ path: "/Work/old.md", reason: "changed", by: "another user", byKind: "user", fileKind: "note" }],
    plan: "p1",
  };

  /** The activity with one agent row, and the changeset endpoints answering with `revert` for an apply. */
  function revertApi(revert: (r: Request) => Response | Promise<Response>, vaults: unknown[] = [{ name: "Work", notes: 1, embeddings: "internal" }]) {
    const previews: string[] = [];
    api(() => json(200, { rows: [agentRow], more: false }), {
      "GET /api/vaults": () => json(200, vaults),
      "POST /api/vaults/Work/changesets/*": (r) => {
        const path = new URL(r.url).pathname;
        if (path.endsWith("/preview")) {
          previews.push(decodeURIComponent(path.split("/")[5]!));
          return json(200, preview);
        }
        return revert(r);
      },
    });
    return previews;
  }

  async function openRevert() {
    const dialog = await openActivity();
    const [first] = await rowsOf(dialog);
    await userEvent.click(within(first!).getByRole("button", { expanded: false }));
    await userEvent.click(within(first!).getByRole("button", { name: "Revert this changeset…" }));
    return screen.findByRole("region", { name: "Revert this changeset" });
  }

  it("previews what goes back and what stays, with who changed it, then reverts in one step", async () => {
    const bodies: unknown[] = [];
    const previews = revertApi(async (r) => {
      bodies.push(await r.json());
      return json(200, { message: "Reverted", reverted: 2 });
    });
    const dialog = await openRevert();

    const changes = await within(dialog).findByRole("list", { name: "What goes back" });
    expect(changes).toHaveTextContent("plan.md gets its earlier state back");
    expect(changes).toHaveTextContent("idea.md goes to the trash");
    expect(within(dialog).getByRole("list", { name: "Left as they are" })).toHaveTextContent("old.md changed since by another user");
    expect(previews).toEqual([agentRow.id]);

    await userEvent.click(within(dialog).getByRole("button", { name: "Revert 2 files" }));

    expect(bodies).toEqual([{ plan: "p1" }]);
    const list = await screen.findByRole("dialog", { name: /History · Work/ });
    expect(await within(list).findByRole("status")).toHaveTextContent("Reverted 2 files.");
  });

  it("shows a refused revert's files and previews again", async () => {
    const previews = revertApi(() => json(409, { error: "Changed since the preview", changed: ["/Work/plan.md"] }));
    const dialog = await openRevert();

    await userEvent.click(await within(dialog).findByRole("button", { name: "Revert 2 files" }));

    expect(await within(dialog).findByText(/Nothing was reverted: .*plan\.md changed since the preview/)).toBeInTheDocument();
    await vi.waitFor(() => expect(previews).toHaveLength(2));
    expect(within(dialog).getByRole("list", { name: "What goes back" })).toBeInTheDocument();
  });

  it("is there but disabled, with the reason, while the vault is read-only for her", async () => {
    revertApi(() => json(500, {}), [{ name: "Work", notes: 1, embeddings: "internal", owner: "bob", level: "read" }]);
    const dialog = await openActivity();
    const [first] = await rowsOf(dialog);
    await userEvent.click(within(first!).getByRole("button", { expanded: false }));

    const button = await within(first!).findByRole("button", { name: "Revert this changeset…" });
    await vi.waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveAccessibleDescription("You can only read Work.");
  });

  it("opens with the preview when the address names a changeset", async () => {
    const previews = revertApi(() => json(500, {}));
    renderApp(["/notes/Work/inbox.md", `/history/Work/activity?revert=${encodeURIComponent(agentRow.id)}`]);
    const dialog = await screen.findByRole("region", { name: "Revert this changeset" });

    expect(await within(dialog).findByRole("list", { name: "What goes back" })).toBeInTheDocument();
    expect(previews).toEqual([agentRow.id]);

    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await within(await screen.findByRole("dialog", { name: /History · Work/ })).findByRole("list", { name: "Changes" })).toBeInTheDocument();
  });
});
