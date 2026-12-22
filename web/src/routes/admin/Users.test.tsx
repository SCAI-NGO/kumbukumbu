// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp } from "../../test/app";

const root = { id: "u0", username: "root", display: "Root", role: "primary_admin" };
const admin = { id: "u1", username: "ada", display: "Ada", role: "admin" };
const plain = { id: "u2", username: "bob", display: "Bob", role: "user" };

const row = (u: typeof root, extra = {}) => ({
  ...u,
  active: true,
  createdAt: "2026-10-01T09:00:00Z",
  lastActiveAt: "2026-10-20T09:00:00Z",
  vaults: 2,
  bytesStored: 1536,
  sharedVaults: 0,
  ...extra,
});

const providers = (sealing: boolean, voiceLocked = false, embeddingsLocked = false) => {
  const none = { defaultConnection: null, personBudget: null, poolBudget: null, maxGroup: null, poolUsed: 0, groups: null, voice: null };
  const voice = { region: "default", zeroRetention: false, model: null, defaultVoice: null, defaultModel: "eleven_flash_v2_5" };
  return {
    sealing,
    keysUnopenable: false,
    types: [],
    connections: [],
    capabilities: {
      embeddings: { ...none, personBudget: sealing ? 500000 : null },
      read: { ...none, personBudget: sealing ? 45000 : null, voice },
      dictate: { ...none, voice: { ...voice, defaultModel: "scribe_v3_live" } },
      llm: { ...none, personBudget: sealing ? 50000 : null },
    },
    locked: { embeddings: embeddingsLocked ? "Ollama" : null, read: voiceLocked ? "ElevenLabs" : null, dictate: voiceLocked ? "ElevenLabs" : null, llm: null },
  };
};

function api(who = admin, extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user: who, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, []),
    "GET /api/admin/users": () =>
      json(200, [row(root), row(admin), row(plain, { lastActiveAt: null, bytesStored: 5 * 1024 * 1024 + 300000, vaults: 0 })]),
    "GET /api/admin/deletions": () => json(200, { configured: true, restored: [] }),
    "GET /api/admin/voice": () => json(404, { error: "This server doesn't offer voice." }),
    "GET /api/admin/providers": () => json(200, providers(false)),
    ...extra,
  });
}

const card = (name: string) => screen.getByRole("row", { name });
/** The row's ⋯, opened. */
const menuOf = async (name: string) => {
  await userEvent.click(within(await screen.findByRole("row", { name })).getByRole("button", { name: `Actions for ${name}` }));
  return screen.getByRole("menu");
};
const choose = async (name: string, item: string) => userEvent.click(within(await menuOf(name)).getByRole("menuitem", { name: item }));

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
});

describe("Admin users", () => {
  it("lists name, handle, role, vaults, storage and when last active, and no vault names", async () => {
    api();
    renderApp("/settings/admin/users");
    const bob = within(await screen.findByRole("row", { name: "Bob" }));
    expect(bob.getByText("@bob")).toBeInTheDocument();
    expect(bob.getByText("User")).toBeInTheDocument();
    expect(bob.getByText("Never")).toBeInTheDocument();
    expect(bob.getByText("0")).toBeInTheDocument();
    expect(bob.getByText("5.3 MB")).toBeInTheDocument();
    expect(bob.queryByText("Deactivated")).not.toBeInTheDocument();
    const ada = within(card("Ada"));
    expect(ada.getByText("Admin")).toBeInTheDocument();
    expect(ada.getByText("20 Oct 2026")).toBeInTheDocument();
    expect(ada.getByText("2")).toBeInTheDocument();
    expect(ada.getByText("1.5 KB")).toBeInTheDocument();
    expect(within(card("Root")).getByText("Primary admin")).toBeInTheDocument();
  });

  it("searches users by name and handle, filters the deactivated ones and sorts by a column", async () => {
    api(admin, { "GET /api/admin/users": () => json(200, [row(root), row(admin, { vaults: 7 }), row(plain, { active: false })]) });
    renderApp("/settings/admin/users");
    const names = () => screen.getAllByRole("row").slice(1).map((r) => r.getAttribute("aria-label"));
    const search = await screen.findByRole("searchbox", { name: "Search users" });
    await userEvent.type(search, "bob");
    expect(names()).toEqual(["Bob"]);
    await userEvent.clear(search);
    expect(names()).toHaveLength(3);
    await userEvent.click(screen.getByRole("button", { name: "Deactivated 1" }));
    expect(names()).toEqual(["Bob"]);
    await userEvent.click(screen.getByRole("button", { name: "Deactivated 1" }));
    const vaults = screen.getByRole("columnheader", { name: "Vaults" });
    await userEvent.click(within(vaults).getByRole("button"));
    await userEvent.click(within(vaults).getByRole("button"));
    expect(vaults).toHaveAttribute("aria-sort", "descending");
    expect(names()).toEqual(["Ada", "Bob", "Root"]);
  });

  it("shows used / limit, red above 80 %, and sets a limit at once from the row's ⋯", async () => {
    const MB = 1024 ** 2;
    const GB = 1024 ** 3;
    const patches: unknown[] = [];
    api(admin, {
      "GET /api/admin/users": () =>
        json(200, [
          row(root, { quota: "default", limitBytes: 2 * GB }),
          row(admin, { quota: "unlimited", limitBytes: null, bytesStored: 1536 }),
          row(plain, { bytesStored: 182 * MB, quota: "default", limitBytes: 2 * GB }),
        ]),
      "PATCH /api/admin/users/u2": async (r) => {
        patches.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    const bob = within(await screen.findByRole("row", { name: "Bob" }));
    expect(bob.getByText("182 MB / 2 GB")).toBeInTheDocument();
    const bar = bob.getByRole("meter", { name: "Storage used" });
    expect(bar).toHaveAttribute("aria-valuenow", "9");
    expect(bar.firstElementChild).toHaveClass("bg-accent");
    // Without a limit, the figure alone and no bar.
    const ada = within(card("Ada"));
    expect(ada.getByText("1.5 KB")).toBeInTheDocument();
    expect(ada.queryByRole("meter")).not.toBeInTheDocument();
    // Another admin doesn't set the primary admin's.
    expect(within(card("Root")).queryByRole("button", { name: /Actions for/ })).not.toBeInTheDocument();

    await choose("Bob", "Set storage limit…");
    const dialog = screen.getByRole("dialog", { name: "Storage limit of Bob" });
    expect(within(dialog).getByRole("radio", { name: "The server's default" })).toBeChecked();
    await userEvent.click(within(dialog).getByRole("radio", { name: "A size of its own" }));
    expect(patches).toEqual([]);
    await userEvent.type(within(dialog).getByRole("spinbutton", { name: "Limit in GB" }), "5.5{Enter}");
    await vi.waitFor(() => expect(patches).toEqual([{ quota: 5.5 * GB }]));
    await userEvent.click(within(dialog).getByRole("radio", { name: "Unlimited" }));
    await vi.waitFor(() => expect(patches).toEqual([{ quota: 5.5 * GB }, { quota: "unlimited" }]));
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Storage limit of Bob" })).not.toBeInTheDocument();
  });

  it("offers no Wikipedia switch: the server's alone decides (external notes design §5.4)", async () => {
    api(admin, { "GET /api/admin/users": () => json(200, [row(root), row(admin), row(plain)]) });
    renderApp("/settings/admin/users");
    const items = within(await menuOf("Bob")).getAllByRole("menuitem").map((i) => i.textContent);
    expect(items).toContain("Set storage limit…");
    expect(items.some((i) => /Wikipedia/.test(i ?? ""))).toBe(false);
  });

  it("Admin_switches_drives_per_person", async () => {
    const patches: unknown[] = [];
    api(admin, {
      "GET /api/admin/users": () => json(200, [row(root), row(admin), row(plain, { webdav: false, webdavOverride: true })]),
      "PATCH /api/admin/users/u2": async (r) => {
        patches.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    await choose("Bob", "WebDAV drives…");
    const dialog = screen.getByRole("dialog", { name: "WebDAV drives of Bob" });
    expect(within(dialog).getByRole("radio", { name: "Allowed" })).toBeChecked();
    await userEvent.click(within(dialog).getByRole("radio", { name: "Not allowed" }));
    await vi.waitFor(() => expect(patches).toEqual([{ mounts: { webdav: false } }]));
    await userEvent.click(within(dialog).getByRole("radio", { name: "As the server" }));
    await vi.waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ mounts: { webdav: null } });
  });

  it("shows the storage bar in red above 80 %", async () => {
    api(admin, { "GET /api/admin/users": () => json(200, [row(plain, { bytesStored: 9 * 1024 ** 2, limitBytes: 10 * 1024 ** 2 })]) });
    renderApp("/settings/admin/users");
    const bar = within(await screen.findByRole("row", { name: "Bob" })).getByRole("meter");
    expect(bar.firstElementChild).toHaveClass("bg-danger");
  });

  it("gives the primary admin's row no actions", async () => {
    api();
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Root" });
    expect(within(card("Root")).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows another admin the primary admin's two-factor removal disabled, and why (L10-03)", async () => {
    api(admin, { "GET /api/admin/users": () => json(200, [row(root, { twoFactor: true }), row(plain, { twoFactor: true })]) });
    renderApp("/settings/admin/users");
    const item = within(await menuOf("Root")).getByRole("menuitem", { name: "Remove two-factor sign-in…" });
    expect(item).toBeDisabled();
    expect(item).toHaveAttribute("title", "Only the primary admin can turn off their own two-factor sign-in, in Settings.");
    await userEvent.keyboard("{Escape}");
    expect(within(await menuOf("Bob")).getByRole("menuitem", { name: "Remove two-factor sign-in…" })).toBeEnabled();
  });

  it("deactivates only after the username was typed", async () => {
    const patches: unknown[] = [];
    api(admin, {
      "PATCH /api/admin/users/u2": async (r) => {
        patches.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    await choose("Bob", "Deactivate…");
    const dialog = screen.getByRole("alertdialog", { name: "Deactivate Bob?" });
    // A deactivation removes the offline copies for good, with what they hadn't uploaded: the admin is told before.
    expect(dialog).toHaveTextContent("Offline copies on their devices are deleted when those devices next reach Kumbu², with any changes not uploaded yet; reactivating doesn't bring them back.");
    const confirm = within(dialog).getByRole("button", { name: "Deactivate" });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Type bob to confirm/), "bo");
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Type bob to confirm/), "b");
    await userEvent.click(confirm);
    await vi.waitFor(() => expect(patches).toEqual([{ active: false }]));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it.each([
    ["deactivates", ["Bob", "Deactivate…"], { active: false }],
    ["makes a user of an admin", ["Ada", "Make user"], { role: "user" }],
  ])("asks for the password when the window is closed and then %s", async (_, button, expected) => {
    const patches: unknown[] = [];
    let tries = 0;
    // The first try finds the password window closed; the repeat after the password goes through.
    const patch = async (r: Request) => {
      patches.push(await r.json());
      return tries++ === 0 ? json(401, { error: "Give your password again.", type: "password-required" }) : noContent();
    };
    api(root, { "PATCH /api/admin/users/u1": patch, "PATCH /api/admin/users/u2": patch, "POST /api/session/confirm": () => noContent() });
    renderApp("/settings/admin/users");
    await choose(button[0], button[1]);
    if (button[1] === "Deactivate…") {
      await userEvent.type(within(screen.getByRole("alertdialog", { name: "Deactivate Bob?" })).getByLabelText(/Type bob to confirm/), "bob");
      await userEvent.click(within(screen.getByRole("alertdialog", { name: "Deactivate Bob?" })).getByRole("button", { name: "Deactivate" }));
    }

    const prompt = await screen.findByRole("alertdialog", { name: "Confirm your password" });
    await userEvent.type(within(prompt).getByLabelText("Your password"), "correct horse battery staple");
    await userEvent.click(within(prompt).getByRole("button", { name: "Confirm" }));

    await vi.waitFor(() => expect(patches).toEqual([expected, expected]));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reactivates a deactivated user, again with the username typed", async () => {
    const patches: unknown[] = [];
    api(admin, {
      "GET /api/admin/users": () => json(200, [row(root), row(admin), row(plain, { active: false })]),
      "PATCH /api/admin/users/u2": async (r) => {
        patches.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    const bob = within(await screen.findByRole("row", { name: "Bob" }));
    expect(bob.getByText("Deactivated")).toBeInTheDocument();
    await choose("Bob", "Reactivate…");
    const dialog = screen.getByRole("alertdialog", { name: "Reactivate Bob?" });
    await userEvent.type(within(dialog).getByLabelText(/Type bob to confirm/), "bob");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reactivate" }));
    await vi.waitFor(() => expect(patches).toEqual([{ active: true }]));
  });

  it("offers 'Delete for a privacy request…' for an active user, not for the admin's own row or the primary admin", async () => {
    api();
    renderApp("/settings/admin/users");
    const bob = within(await screen.findByRole("row", { name: "Bob" }));
    expect(bob.getByText("@bob")).toBeInTheDocument();
    expect(within(await menuOf("Bob")).getByRole("menuitem", { name: "Delete for a privacy request…" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(within(await menuOf("Ada")).queryByRole("menuitem", { name: /Delete/ })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(within(card("Root")).queryByRole("button", { name: /Actions for/ })).not.toBeInTheDocument();
  });

  it("offers it for a deactivated user too", async () => {
    api(admin, { "GET /api/admin/users": () => json(200, [row(root), row(admin), row(plain, { active: false })]) });
    renderApp("/settings/admin/users");
    expect(within(await menuOf("Bob")).getByRole("menuitem", { name: "Delete for a privacy request…" })).toBeInTheDocument();
  });

  it("the dialog says the reminder text and needs the password and the username, then shows the receipt", async () => {
    const bodies: unknown[] = [];
    api(admin, {
      "POST /api/admin/users/u2/delete": async (r) => {
        bodies.push(await r.json());
        return json(200, {
          userId: "u2",
          username: "bob",
          deletedBy: "ada",
          deletedAt: "2026-10-27T10:15:00Z",
          vaults: 2,
          notes: 41,
          attachments: 0,
          apiKeys: 1,
          connections: 0,
          invitations: 1,
          externalProviders: [],
          privacyContact: null,
          listed: true,
        });
      },
    });
    renderApp("/settings/admin/users");
    await choose("Bob", "Delete for a privacy request…");
    const dialog = screen.getByRole("alertdialog", { name: "Delete Bob for a privacy request?" });
    expect(dialog).toHaveTextContent(
      "Before you go on: make sure the request really comes from this person, and answer within one month (GDPR Art. 12(3)). Their account goes for good, with every vault and note, the history, trash and checkpoints, their API keys and app connections. Nobody can bring it back. Backups are not reached.",
    );
    const confirm = within(dialog).getByRole("button", { name: "Delete" });
    await userEvent.type(within(dialog).getByLabelText(/Type bob to confirm/), "bob");
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Your password"), "admin password, long");
    await userEvent.click(confirm);
    await vi.waitFor(() => expect(bodies).toEqual([{ password: "admin password, long", confirm: "bob" }]));

    const receipt = await screen.findByRole("dialog", { name: "Deleted for a privacy request" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(receipt).toHaveTextContent("Vaults: 2");
    expect(receipt).toHaveTextContent("Notes: 41");
    expect(receipt).toHaveTextContent("API keys (incl. revoked): 1");
    expect(within(receipt).getByRole("button", { name: "Download receipt" })).toBeInTheDocument();
    expect(within(receipt).getByRole("button", { name: "Copy reply" })).toBeInTheDocument();
    await userEvent.click(within(receipt).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Deleted for a privacy request" })).not.toBeInTheDocument();
  });

  it("counts the user's shared vaults in the dialog, sends the choice and names no vault", async () => {
    const bodies: unknown[] = [];
    api(admin, {
      "GET /api/admin/users": () => json(200, [row(root), row(admin), row(plain, { sharedVaults: 2 })]),
      "POST /api/admin/users/u2/delete": async (r) => {
        bodies.push(await r.json());
        return json(200, {
          userId: "u2", username: "bob", deletedBy: "ada", deletedAt: "2026-10-27T10:15:00Z", vaults: 0, notes: 0, attachments: 0, apiKeys: 0,
          connections: 0, invitations: 0, externalProviders: [], privacyContact: null, listed: true, sharedVaultsScheduled: ["2026-11-03T10:15:00Z"],
        });
      },
    });
    renderApp("/settings/admin/users");
    await choose("Bob", "Delete for a privacy request…");
    const dialog = screen.getByRole("alertdialog", { name: "Delete Bob for a privacy request?" });
    const group = within(dialog).getByRole("group", { name: "Their shared vaults" });
    expect(group).toHaveTextContent("2 vaults shared with others");
    const give = within(group).getByRole("radio", { name: /Give members 7 days/ });
    expect(give).toBeChecked();
    // More than one: each of them.
    expect(give.closest("label")).toHaveTextContent("Give members 7 days: each stays read-only for its members for 7 days");
    const now = within(group).getByRole("radio", { name: /Delete them for everyone now/ });
    expect(now.closest("label")).toHaveTextContent("Delete them for everyone now: each is deleted at once, and each member is told");
    await userEvent.click(now);
    await userEvent.type(within(dialog).getByLabelText(/Type bob to confirm/), "bob");
    await userEvent.type(within(dialog).getByLabelText("Your password"), "admin password, long");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(bodies).toEqual([{ password: "admin password, long", confirm: "bob", sharedVaults: "delete-now" }]));
    expect(await screen.findByRole("dialog", { name: "Deleted for a privacy request" })).toHaveTextContent("scheduled for deletion on 2026-11-03 10:15 UTC");
  });

  it("offers no choice for a user with no shared vaults", async () => {
    const bodies: unknown[] = [];
    api(admin, {
      "POST /api/admin/users/u2/delete": async (r) => {
        bodies.push(await r.json());
        return json(400, { error: "no" });
      },
    });
    renderApp("/settings/admin/users");
    await choose("Bob", "Delete for a privacy request…");
    const dialog = screen.getByRole("alertdialog", { name: "Delete Bob for a privacy request?" });
    expect(within(dialog).queryByRole("radio")).not.toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/Type bob to confirm/), "bob");
    await userEvent.type(within(dialog).getByLabelText("Your password"), "admin password, long");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(bodies).toEqual([{ password: "admin password, long", confirm: "bob" }]));
  });

  it("shows the server's sentence when the deletion is refused, and no receipt", async () => {
    api(admin, { "POST /api/admin/users/u2/delete": () => json(400, { error: "Your password is wrong." }) });
    renderApp("/settings/admin/users");
    await choose("Bob", "Delete for a privacy request…");
    const dialog = screen.getByRole("alertdialog");
    await userEvent.type(within(dialog).getByLabelText(/Type bob to confirm/), "bob");
    await userEvent.type(within(dialog).getByLabelText("Your password"), "wrong password, long");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Your password is wrong.");
    expect(screen.queryByRole("dialog", { name: "Deleted for a privacy request" })).not.toBeInTheDocument();
  });

  it("shows no restore warning when no deleted user is back", async () => {
    const fetch = api();
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    // Only once the check has answered does its absence mean anything.
    await vi.waitFor(() => expect(fetch.mock.calls.some(([r]) => new URL(r.url).pathname === "/api/admin/deletions")).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/A backup restore brought back/)).not.toBeInTheDocument();
    expect(screen.queryByText(/won't be noticed/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete again…" })).not.toBeInTheDocument();
  });

  it("leaves a missing list of deletions to the Server tab's health", async () => {
    const fetch = api(admin, { "GET /api/admin/deletions": () => json(200, { configured: false, restored: [] }) });
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    await vi.waitFor(() => expect(fetch.mock.calls.some(([r]) => new URL(r.url).pathname === "/api/admin/deletions")).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/keeps no list of deleted users/)).not.toBeInTheDocument();
  });

  it("shows the server's sentence when the restore check fails", async () => {
    api(admin, { "GET /api/admin/deletions": () => json(403, { error: "The check failed." }) });
    renderApp("/settings/admin/users");
    expect(await screen.findByText("The check failed.")).toBeInTheDocument();
  });

  it("the users page shows the restore warning and 'Delete again…' when restored users exist", async () => {
    const bodies: unknown[] = [];
    let restored = [
      { id: "u7", username: "anna", display: "Anna" },
      { id: "u8", username: "max", display: "Max" },
    ];
    const receipt = (id: string, username: string) => ({
      userId: id,
      username,
      deletedBy: "ada",
      deletedAt: "2026-10-27T10:15:00Z",
      vaults: 1,
      notes: 3,
      attachments: 0,
      apiKeys: 0,
      connections: 0,
      invitations: 0,
      externalProviders: [],
      privacyContact: null,
      listed: true,
    });
    api(admin, {
      "GET /api/admin/deletions": () => json(200, { configured: true, restored }),
      "POST /api/admin/deletions/repeat": async (r) => {
        bodies.push(await r.json());
        restored = [];
        return json(200, [receipt("u7", "anna"), receipt("u8", "max")]);
      },
    });
    renderApp("/settings/admin/users");
    const warning = await screen.findByText("A backup restore brought back 2 deleted user(s): anna, max. Delete them again?");
    // A standing note, not an alert announced on every visit.
    expect(warning.closest('[role="status"]')).not.toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete again…" }));
    const dialog = screen.getByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Delete again" });
    expect(within(dialog).queryByLabelText(/to confirm/)).not.toBeInTheDocument();
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Your password"), "admin password, long");
    await userEvent.click(confirm);
    await vi.waitFor(() => expect(bodies).toEqual([{ password: "admin password, long" }]));

    // One receipt after the other.
    expect(await screen.findByRole("dialog", { name: "Deleted for a privacy request" })).toHaveTextContent("Username: anna");
    await userEvent.click(within(screen.getByRole("dialog", { name: "Deleted for a privacy request" })).getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("dialog", { name: "Deleted for a privacy request" })).toHaveTextContent("Username: max");
    await userEvent.click(within(screen.getByRole("dialog", { name: "Deleted for a privacy request" })).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Deleted for a privacy request" })).not.toBeInTheDocument();
    await vi.waitFor(() => expect(screen.queryByText(/A backup restore brought back/)).not.toBeInTheDocument());
  });

  it("changes a role", async () => {
    const patches: unknown[] = [];
    api(admin, {
      "PATCH /api/admin/users/u2": async (r) => {
        patches.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    await choose("Bob", "Make admin…");
    const dialog = screen.getByRole("alertdialog", { name: "Make Bob an admin?" });
    expect(within(dialog).getByRole("button", { name: "Make admin" })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse battery staple");
    await userEvent.click(within(dialog).getByRole("button", { name: "Make admin" }));
    await vi.waitFor(() => expect(patches).toEqual([{ role: "admin", password: "correct horse battery staple" }]));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("makes an admin a user without the password", async () => {
    const patches: unknown[] = [];
    api(root, {
      "PATCH /api/admin/users/u1": async (r) => {
        patches.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    await choose("Ada", "Make user");
    await vi.waitFor(() => expect(patches).toEqual([{ role: "user" }]));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("keeps the promotion open with the server's sentence for a wrong password", async () => {
    api(admin, { "PATCH /api/admin/users/u2": () => json(400, { error: "Your password is wrong." }) });
    renderApp("/settings/admin/users");
    await choose("Bob", "Make admin…");
    const dialog = screen.getByRole("alertdialog", { name: "Make Bob an admin?" });
    await userEvent.type(within(dialog).getByLabelText("Your password"), "not my password");
    await userEvent.click(within(dialog).getByRole("button", { name: "Make admin" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Your password is wrong.");
  });

  it("offers to make another admin a user, and shows the server's sentence when it refuses", async () => {
    api(root, {
      "PATCH /api/admin/users/u1": () => json(403, { error: "Nope, not today." }),
    });
    renderApp("/settings/admin/users");
    await choose("Ada", "Make user");
    expect(await screen.findByRole("alert")).toHaveTextContent("Nope, not today.");
  });

  it("offers no demotion of oneself, but still the promotion of others", async () => {
    api();
    renderApp("/settings/admin/users");
    expect(within(await menuOf("Ada")).queryByRole("menuitem", { name: "Make user" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(within(await menuOf("Bob")).getByRole("menuitem", { name: "Make admin…" })).toBeInTheDocument();
  });

  it("refetches the session after a role change", async () => {
    const fetch = api(admin, { "PATCH /api/admin/users/u2": () => noContent() });
    renderApp("/settings/admin/users");
    await choose("Bob", "Make admin…");
    await userEvent.type(screen.getByLabelText("Your password"), "correct horse battery staple");
    await userEvent.click(screen.getByRole("button", { name: "Make admin" }));
    // A session read that comes after the PATCH.
    await vi.waitFor(() => {
      const calls = fetch.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`);
      expect(calls.slice(calls.indexOf("PATCH /api/admin/users/u2")).includes("GET /api/session")).toBe(true);
    });
  });

  it("offers no deactivation of oneself", async () => {
    api();
    renderApp("/settings/admin/users");
    expect(within(await menuOf("Ada")).queryByRole("menuitem", { name: /Deactivate/ })).not.toBeInTheDocument();
  });

  it("tells a plain user that only an admin can see it, without asking for the data", async () => {
    const fetch = api(plain);
    renderApp("/settings/admin/users");
    expect(await screen.findByText("Only an admin can see this.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Settings" })).toHaveTextContent("Only an admin can see this.");
    expect(screen.queryByRole("row")).not.toBeInTheDocument();
    expect(fetch.mock.calls.some(([r]) => new URL(r.url).pathname.startsWith("/api/admin"))).toBe(false);
  });
});

describe("Admin users: voice allowances", () => {
  const voice = (extra = {}) => ({
    defaultCharacters: 45000,
    defaultMinutes: null,
    users: [
      { id: "u0", characters: "default", minutes: "default", charactersAllowed: 45000, minutesAllowed: null, usedCharacters: 0, usedSeconds: 0 },
      { id: "u1", characters: "unlimited", minutes: "default", charactersAllowed: null, minutesAllowed: null, usedCharacters: 120, usedSeconds: 0 },
      { id: "u2", characters: "default", minutes: "60", charactersAllowed: 45000, minutesAllowed: 60, usedCharacters: 9000, usedSeconds: 300 },
    ],
    ...extra,
  });

  it("shows nothing of voice where the server has no quotas", async () => {
    api();
    renderApp("/settings/admin/users");
    expect(within(await menuOf("Bob")).queryByRole("menuitem", { name: "Set voice allowances…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /Voice/ })).not.toBeInTheDocument();
  });

  it("shows this month's use and sets each allowance at once from the row's ⋯", async () => {
    const puts: unknown[] = [];
    api(admin, {
      "GET /api/admin/voice": () => json(200, voice()),
      "PUT /api/admin/voice/users/u2": async (r) => {
        puts.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    const bob = within(await screen.findByRole("row", { name: "Bob" }));
    expect(await bob.findByText("9,000 / 45,000 characters")).toBeInTheDocument();
    expect(bob.getByText("5 / 60 min")).toBeInTheDocument();
    expect(within(card("Ada")).getByText("120 characters")).toBeInTheDocument();
    // Another admin doesn't set the primary admin's.
    expect(within(card("Root")).queryByRole("button", { name: /Actions for/ })).not.toBeInTheDocument();

    await choose("Bob", "Set voice allowances…");
    const dialog = screen.getByRole("dialog", { name: "Voice allowances of Bob" });
    const reading = within(within(dialog).getByRole("group", { name: "Reading aloud" }));
    const dictation = within(within(dialog).getByRole("group", { name: "Dictation" }));
    expect(reading.getByRole("radio", { name: "The server's default (45,000 characters)" })).toBeChecked();
    expect(reading.getByText("Used this month: 9,000 characters")).toBeInTheDocument();
    expect(dictation.getByRole("radio", { name: "An allowance of its own" })).toBeChecked();
    expect(dictation.getByRole("spinbutton", { name: "Minutes a month" })).toHaveValue(60);
    expect(dictation.getByText("Used this month: 5 min")).toBeInTheDocument();

    await userEvent.click(reading.getByRole("radio", { name: "An allowance of its own" }));
    expect(puts).toEqual([]);
    await userEvent.type(reading.getByRole("spinbutton", { name: "Characters a month" }), "90000{Enter}");
    await vi.waitFor(() => expect(puts).toEqual([{ characters: 90000, minutes: 60 }]));
    await userEvent.click(dictation.getByRole("radio", { name: "Unlimited" }));
    await vi.waitFor(() => expect(puts).toEqual([{ characters: 90000, minutes: 60 }, { characters: 90000, minutes: "unlimited" }]));
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Voice allowances of Bob" })).not.toBeInTheDocument();
  });

  it("says no limit for the default where the server sets none", async () => {
    api(admin, { "GET /api/admin/voice": () => json(200, voice()) });
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    await choose("Ada", "Set voice allowances…");
    const dictation = within(within(screen.getByRole("dialog", { name: "Voice allowances of Ada" })).getByRole("group", { name: "Dictation" }));
    expect(dictation.getByRole("radio", { name: "The server's default (no limit)" })).toBeChecked();
  });
});

describe("Admin users: external providers", () => {
  it("offers nothing of the providers without a sealing key", async () => {
    api();
    renderApp("/settings/admin/users");
    expect(within(await menuOf("Bob")).queryByRole("menuitem", { name: "External providers…" })).not.toBeInTheDocument();
  });

  it("picks a person for AI actions and sets their own budget in tokens", async () => {
    const puts: unknown[] = [];
    api(admin, {
      "GET /api/admin/providers": () => json(200, providers(true)),
      "GET /api/admin/providers/users/u2": () => json(200, { picks: [], budgets: {} }),
      "PUT /api/admin/providers/users/u2": async (r) => {
        puts.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    await choose("Bob", "External providers…");
    const dialog = within(await screen.findByRole("dialog", { name: "External providers of Bob" }));
    const budget = within(dialog.getByRole("group", { name: "AI actions a month" }));
    expect(await budget.findByRole("radio", { name: "The server's default (50,000 tokens)" })).toBeChecked();

    await userEvent.click(dialog.getByRole("checkbox", { name: "The server's keys serve them for AI actions, where a connection serves people I pick" }));
    await vi.waitFor(() => expect(puts).toEqual([{ picks: ["llm"] }]));
    await userEvent.click(budget.getByRole("radio", { name: "An allowance of its own" }));
    await userEvent.type(budget.getByRole("spinbutton", { name: "Tokens a month" }), "20000{Enter}");
    await vi.waitFor(() => expect(puts).toEqual([{ picks: ["llm"] }, { budgets: { llm: 20000 } }]));
    await userEvent.click(budget.getByRole("radio", { name: "Unlimited" }));
    await vi.waitFor(() => expect(puts.at(-1)).toEqual({ budgets: { llm: -1 } }));
    await userEvent.click(budget.getByRole("radio", { name: /^The server's default/ }));
    await vi.waitFor(() => expect(puts.at(-1)).toEqual({ budgets: { llm: null } }));
  });

  it("says why a decimal allowance isn't applied", async () => {
    const puts: unknown[] = [];
    api(admin, {
      "GET /api/admin/providers": () => json(200, providers(true)),
      "GET /api/admin/providers/users/u2": () => json(200, { picks: [], budgets: {} }),
      "PUT /api/admin/providers/users/u2": async (r) => {
        puts.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    await choose("Bob", "External providers…");
    const dialog = within(await screen.findByRole("dialog", { name: "External providers of Bob" }));
    const budget = within(dialog.getByRole("group", { name: "AI actions a month" }));
    await userEvent.click(await budget.findByRole("radio", { name: "An allowance of its own" }));
    await userEvent.type(budget.getByRole("spinbutton", { name: "Tokens a month" }), "1.5{Enter}");
    expect(await budget.findByRole("alert")).toHaveTextContent("Enter a whole number, 0 or more.");
    expect(puts).toEqual([]);
  });

  it("picks a person for dictation without dropping their AI pick", async () => {
    const puts: unknown[] = [];
    api(admin, {
      "GET /api/admin/providers": () => json(200, providers(true)),
      "GET /api/admin/providers/users/u2": () => json(200, { picks: ["llm"], budgets: {} }),
      "PUT /api/admin/providers/users/u2": async (r) => {
        puts.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    await choose("Bob", "External providers…");
    const dialog = within(await screen.findByRole("dialog", { name: "External providers of Bob" }));
    const dictation = await dialog.findByRole("checkbox", { name: "The server's keys serve them for dictation, where a connection serves people I pick" });
    expect(dictation).not.toBeChecked();
    expect(dialog.getByRole("checkbox", { name: "The server's keys serve them for AI actions, where a connection serves people I pick" })).toBeChecked();
    await userEvent.click(dictation);
    await vi.waitFor(() => expect(puts).toEqual([{ picks: ["llm", "dictate"] }]));
    await userEvent.click(dialog.getByRole("checkbox", { name: "The server's keys serve them for AI actions, where a connection serves people I pick" }));
    await vi.waitFor(() => expect(puts.at(-1)).toEqual({ picks: ["dictate"] }));
  });

  it("shows a pick as stored again when its save fails", async () => {
    api(admin, {
      "GET /api/admin/providers": () => json(200, providers(true)),
      "GET /api/admin/providers/users/u2": () => json(200, { picks: ["llm"], budgets: {} }),
      "PUT /api/admin/providers/users/u2": () => json(409, { error: "Something changed meanwhile." }),
    });
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    await choose("Bob", "External providers…");
    const dialog = within(await screen.findByRole("dialog", { name: "External providers of Bob" }));
    const reading = await dialog.findByRole("checkbox", { name: "The server's keys serve them for reading aloud, where a connection serves people I pick" });
    await userEvent.click(reading);
    expect(await dialog.findByText("Something changed meanwhile.")).toBeInTheDocument();
    expect(reading).not.toBeChecked();
    expect(dialog.getByRole("checkbox", { name: "The server's keys serve them for AI actions, where a connection serves people I pick" })).toBeChecked();
  });

  it("sets a reading budget in characters", async () => {
    const puts: unknown[] = [];
    api(admin, {
      "GET /api/admin/providers": () => json(200, providers(true)),
      "GET /api/admin/providers/users/u2": () => json(200, { picks: [], budgets: { dictate: 30 } }),
      "PUT /api/admin/providers/users/u2": async (r) => {
        puts.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    await choose("Bob", "External providers…");
    const dialog = within(await screen.findByRole("dialog", { name: "External providers of Bob" }));
    const reading = within(await dialog.findByRole("group", { name: "Reading aloud a month" }));
    expect(reading.getByRole("radio", { name: "The server's default (45,000 characters)" })).toBeChecked();
    const dictation = within(dialog.getByRole("group", { name: "Dictation a month" }));
    expect(dictation.getByRole("radio", { name: "The server's default (no limit)" })).not.toBeChecked();
    expect(dictation.getByRole("spinbutton", { name: "Minutes a month" })).toHaveValue(30);
    await userEvent.click(reading.getByRole("radio", { name: "An allowance of its own" }));
    await userEvent.type(reading.getByRole("spinbutton", { name: "Characters a month" }), "90000{Enter}");
    await vi.waitFor(() => expect(puts).toEqual([{ budgets: { read: 90000 } }]));
  });

  it("offers no voice budgets where voice is locked, and keeps the legacy allowances", async () => {
    api(admin, {
      "GET /api/admin/providers": () => json(200, providers(true, true)),
      "GET /api/admin/providers/users/u2": () => json(200, { picks: [], budgets: {} }),
      "GET /api/admin/voice": () =>
        json(200, {
          defaultCharacters: 45000,
          defaultMinutes: null,
          users: [{ id: "u2", characters: "default", minutes: "default", charactersAllowed: 45000, minutesAllowed: null, usedCharacters: 9000, usedSeconds: 0 }],
        }),
    });
    renderApp("/settings/admin/users");
    expect(await within(await screen.findByRole("row", { name: "Bob" })).findByText("9,000 / 45,000 characters")).toBeInTheDocument();
    expect(within(await menuOf("Bob")).getByRole("menuitem", { name: "Set voice allowances…" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: "External providers…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "External providers of Bob" }));
    expect(await dialog.findByRole("group", { name: "AI actions a month" })).toBeInTheDocument();
    expect(dialog.queryByRole("group", { name: "Reading aloud a month" })).not.toBeInTheDocument();
    expect(dialog.queryByRole("group", { name: "Dictation a month" })).not.toBeInTheDocument();
    // Semantic search and AI actions.
    expect(dialog.getAllByRole("checkbox")).toHaveLength(2);
  });
  it("words a person's semantic search budget as an allowance once budgets pause indexing", async () => {
    const paused = providers(true);
    api(admin, {
      "GET /api/admin/providers": () => json(200, { ...paused, capabilities: { ...paused.capabilities, embeddings: { ...paused.capabilities.embeddings, pauseOverBudget: true } } }),
      "GET /api/admin/providers/users/u2": () => json(200, { picks: [], budgets: {} }),
    });
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    await choose("Bob", "External providers…");
    const dialog = within(await screen.findByRole("dialog", { name: "External providers of Bob" }));
    const budget = within(await dialog.findByRole("group", { name: "Semantic search a month" }));
    expect(budget.getByRole("radio", { name: "The server's default (500,000 tokens)" })).toBeChecked();
    expect(budget.getByRole("radio", { name: "Unlimited" })).toBeInTheDocument();
    expect(budget.queryByRole("radio", { name: "No warning" })).not.toBeInTheDocument();
  });

  it("sets a person's semantic search threshold without dropping her other picks", async () => {
    const puts: unknown[] = [];
    api(admin, {
      "GET /api/admin/providers": () => json(200, providers(true)),
      "GET /api/admin/providers/users/u2": () => json(200, { picks: ["llm"], budgets: {} }),
      "PUT /api/admin/providers/users/u2": async (r) => {
        puts.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    await choose("Bob", "External providers…");
    const dialog = within(await screen.findByRole("dialog", { name: "External providers of Bob" }));
    const search = await dialog.findByRole("checkbox", { name: "The server's keys serve them for semantic search, where a connection serves people I pick" });
    expect(search).not.toBeChecked();
    await userEvent.click(search);
    await vi.waitFor(() => expect(puts).toEqual([{ picks: ["llm", "embeddings"] }]));
    const threshold = within(dialog.getByRole("group", { name: "Semantic search: warn above, a month" }));
    expect(threshold.getByRole("radio", { name: "The server's default (500,000 tokens)" })).toBeChecked();
    // Thresholds only warn: no wording of an allowance.
    expect(threshold.getByRole("radio", { name: "No warning" })).toBeInTheDocument();
    expect(threshold.queryByRole("radio", { name: "Unlimited" })).not.toBeInTheDocument();
    expect(threshold.queryByRole("radio", { name: "An allowance of its own" })).not.toBeInTheDocument();
    await userEvent.click(threshold.getByRole("radio", { name: "A threshold of its own" }));
    await userEvent.type(threshold.getByRole("spinbutton", { name: "Warn above (tokens a month)" }), "2000000{Enter}");
    await vi.waitFor(() => expect(puts).toEqual([{ picks: ["llm", "embeddings"] }, { budgets: { embeddings: 2000000 } }]));
    expect(dialog.getByRole("checkbox", { name: "The server's keys serve them for AI actions, where a connection serves people I pick" })).toBeChecked();
  });

  it("offers no semantic search where it is locked", async () => {
    api(admin, {
      "GET /api/admin/providers": () => json(200, providers(true, false, true)),
      "GET /api/admin/providers/users/u2": () => json(200, { picks: [], budgets: {} }),
    });
    renderApp("/settings/admin/users");
    await screen.findByRole("row", { name: "Bob" });
    await choose("Bob", "External providers…");
    const dialog = within(await screen.findByRole("dialog", { name: "External providers of Bob" }));
    expect(await dialog.findByRole("group", { name: "AI actions a month" })).toBeInTheDocument();
    expect(dialog.queryByRole("group", { name: "Semantic search: warn above, a month" })).not.toBeInTheDocument();
  });
});
