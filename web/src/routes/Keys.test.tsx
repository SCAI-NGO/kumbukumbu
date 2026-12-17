// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { timeText } from "../components/Sheet";
import { useSession } from "../state/session";
import { fakeApi, json, navigateAway, noContent, renderApp, user } from "../test/app";

const secret = "kumbu_Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56";
const vaults = [
  { name: "Work", notes: 3 },
  { name: "Home", notes: 1 },
];
const listed = {
  id: "k1",
  name: "Laptop",
  prefix: "Ab12Cd",
  vaults: { Work: "write", Home: "read" },
  createdAt: "2026-10-01T09:00:00Z",
  lastUsedAt: null,
  revokedAt: null,
  expiresAt: null as string | null,
  publish: [] as string[],
};
const revoked = { ...listed, id: "k0", name: "Old phone", prefix: "Zz99Yy", vaults: { Home: "read" }, revokedAt: "2026-10-02T09:00:00Z" };

function api(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, vaults),
    "GET /api/keys": () => json(200, [revoked, listed]),
    "GET /api/connections": () => json(200, []),
    ...overrides,
  });
}

const row = (name: string) => screen.getByRole("listitem", { name });

/** The row's ⋯, opened. */
async function menuOf(name: string) {
  await userEvent.click(within(row(name)).getByRole("button", { name: `Actions for ${name}` }));
  return screen.getByRole("menu");
}

async function openNewKey() {
  await userEvent.click(await screen.findByRole("button", { name: "New key" }));
  return screen.getByRole("dialog", { name: "New API key" });
}

async function createKey(queryClient?: QueryClient) {
  const fetch = api({
    "POST /api/keys": () => json(201, { key: secret, apiKey: { ...listed, id: "k2", name: "Claude", vaults: { Work: "write" } } }),
  });
  const router = renderApp("/settings/access/keys", queryClient);
  const dialog = await openNewKey();
  await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
  await userEvent.click(within(within(dialog).getByRole("group", { name: "Work" })).getByLabelText("Write"));
  await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));
  await screen.findByText(secret);
  return { fetch, router };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
});

describe("Keys", () => {
  it("lists a key as a compact row: name, prefix, its vaults in plain words, created, last used and expiry", async () => {
    api();
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    const item = row("Laptop");
    expect(item).toHaveAttribute("id", "key-k1");
    expect(item).toHaveTextContent("Ab12Cd…");
    expect(within(item).getByText("Work: Write · Home: Read")).toBeInTheDocument();
    expect(item).toHaveTextContent("Created 1 Oct 2026 · never used · doesn't expire");
    expect(within(item).queryByRole("button", { name: /Revoke/ })).not.toBeInTheDocument();
    expect(within(await menuOf("Laptop")).getByRole("menuitem", { name: "Revoke…" })).toBeInTheDocument();
  });

  it("collapses the revoked and expired keys at the end, without a ⋯", async () => {
    const gone = { ...listed, id: "k4", name: "Gone", expiresAt: "2026-01-31T09:00:00Z" };
    api({ "GET /api/keys": () => json(200, [revoked, listed, gone]) });
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    expect(screen.queryByText("Old phone")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "2 revoked or expired ›" }));
    expect(row("Old phone")).toHaveTextContent("revoked 2 Oct 2026");
    expect(row("Gone")).toHaveTextContent("expired 31 Jan 2026");
    for (const name of ["Old phone", "Gone"]) expect(within(row(name)).queryByRole("button", { name: /Actions for/ })).not.toBeInTheDocument();
  });

  it("names the rights Read, Write and Maintain, in plain text", async () => {
    api({ "GET /api/keys": () => json(200, [{ ...listed, vaults: { Work: "maintain", Home: "write" } }]) });
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    expect(row("Laptop")).toHaveTextContent("Work: Maintain · Home: Write");
    expect(row("Laptop").querySelectorAll(".text-warning")).toHaveLength(0);
  });

  it("shows when a key was last used, to the minute", async () => {
    api({ "GET /api/keys": () => json(200, [{ ...listed, lastUsedAt: "2026-10-05T14:37:00Z" }]) });
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    expect(row("Laptop")).toHaveTextContent(`last used ${timeText("2026-10-05T14:37:00Z")}`);
  });

  it("sorts the keys newest first, or by least recent use: never used first, then the oldest use", async () => {
    api({
      "GET /api/keys": () =>
        json(200, [
          { ...listed, id: "a", name: "Alpha", createdAt: "2026-10-01T09:00:00Z", lastUsedAt: "2026-10-20T09:00:00Z" },
          { ...listed, id: "b", name: "Bravo", createdAt: "2026-10-02T09:00:00Z", lastUsedAt: null },
          { ...listed, id: "c", name: "Charlie", createdAt: "2026-10-03T09:00:00Z", lastUsedAt: "2026-10-03T09:00:00Z" },
          { ...listed, id: "d", name: "Delta", createdAt: "2026-10-04T09:00:00Z", lastUsedAt: "2026-10-10T09:00:00Z" },
          { ...listed, id: "e", name: "Echo", createdAt: "2026-10-05T09:00:00Z", lastUsedAt: null },
        ]),
    });
    renderApp("/settings/access/keys");
    await screen.findByText("Alpha");
    const names = () => within(screen.getByRole("region", { name: "API keys" })).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"));
    const sort = screen.getByRole("combobox", { name: "Sort API keys" });

    expect(sort).toHaveValue("newest");
    expect(within(sort).getAllByRole("option").map((o) => o.textContent)).toEqual(["Newest first", "Least recently used"]);
    expect(names()).toEqual(["Echo", "Delta", "Charlie", "Bravo", "Alpha"]);

    await userEvent.selectOptions(sort, "Least recently used");
    expect(names()).toEqual(["Bravo", "Echo", "Charlie", "Delta", "Alpha"]);

    await userEvent.selectOptions(sort, "Newest first");
    expect(names()).toEqual(["Echo", "Delta", "Charlie", "Bravo", "Alpha"]);
  });

  it("offers no sort for a single key", async () => {
    api({ "GET /api/keys": () => json(200, [listed]) });
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    expect(screen.queryByRole("combobox", { name: "Sort API keys" })).not.toBeInTheDocument();
  });

  it("searches the keys by name and by vault", async () => {
    api({ "GET /api/keys": () => json(200, [listed, { ...listed, id: "k2", name: "Phone", vaults: { Home: "read" } }]) });
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    await userEvent.type(screen.getByRole("searchbox", { name: "Search API keys" }), "Work");
    expect(screen.getByRole("listitem", { name: "Laptop" })).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Phone" })).not.toBeInTheDocument();
  });

  it("marks a key paired from Obsidian as an Obsidian device", async () => {
    api({ "GET /api/keys": () => json(200, [{ ...listed, kind: "agent" }, { ...listed, id: "k5", name: "Work – Obsidian Laptop", kind: "device" }]) });
    renderApp("/settings/access/keys");
    const device = (await screen.findByText("Work – Obsidian Laptop")).closest("li")!;
    expect(device).toHaveTextContent("Obsidian device");
    expect(screen.getByText("Laptop").closest("li")!).not.toHaveTextContent("Obsidian device");
  });

  it("revokes a key only after confirming", async () => {
    let revokedCalls = 0;
    api({ "DELETE /api/keys/k1": () => (revokedCalls++, noContent()) });
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    await userEvent.click(within(await menuOf("Laptop")).getByRole("menuitem", { name: "Revoke…" }));
    const confirm = screen.getByRole("alertdialog");
    expect(confirm).toHaveTextContent("Revoke Laptop?");
    expect(confirm).toHaveTextContent("Agents using this key lose access at once.");
    await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(revokedCalls).toBe(0);

    await userEvent.click(within(await menuOf("Laptop")).getByRole("menuitem", { name: "Revoke…" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(revokedCalls).toBe(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("needs a name and at least one vault with a right", async () => {
    api();
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    const create = within(dialog).getByRole("button", { name: "Create key" });
    const work = within(dialog).getByRole("group", { name: "Work" });
    expect(within(work).getByLabelText("None")).toBeChecked();
    expect(create).toBeDisabled();

    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    expect(create).toBeDisabled();
    await userEvent.click(within(work).getByLabelText("Read"));
    expect(create).toBeEnabled();
    await userEvent.click(within(work).getByLabelText("None"));
    expect(create).toBeDisabled();
  });

  it("sends the name and the chosen rights, and shows the server's sentence on a refusal", async () => {
    const bodies: unknown[] = [];
    api({
      "POST /api/keys": async (r) => (bodies.push(await r.json()), json(409, { error: "You already have a key named 'Claude'." })),
    });
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Work" })).getByLabelText("Write"));
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Home" })).getByLabelText("Read"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));

    expect(await within(dialog).findByText("You already have a key named 'Claude'.")).toBeInTheDocument();
    expect(bodies).toEqual([{ name: "Claude", vaults: { Work: "write", Home: "read" }, expiresInDays: 90 }]);
  });

  it("offers maintain in the warning colour, and sends it", async () => {
    const bodies: unknown[] = [];
    api({ "POST /api/keys": async (r) => (bodies.push(await r.json()), json(409, { error: "No." })) });
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    const work = within(dialog).getByRole("group", { name: "Work" });
    expect(within(work).getByLabelText("Maintain")).toHaveClass("accent-warning");

    await userEvent.click(within(work).getByLabelText("Maintain"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));

    await waitFor(() => expect(bodies).toEqual([{ name: "Claude", vaults: { Work: "maintain" }, expiresInDays: 90 }]));
  });

  it("suggests write for a new key: no vault starts at maintain, and the hint says maintain is a deliberate choice", async () => {
    api();
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    for (const vault of ["Work", "Home"]) {
      const group = within(dialog).getByRole("group", { name: vault });
      expect(within(group).getByLabelText("None")).toBeChecked();
      expect(within(group).getByLabelText("Maintain")).not.toBeChecked();
    }
    expect(dialog).toHaveTextContent("Write is enough for most agents. Maintain also changes the vault's structure: the board's columns, checkpoints.");
  });

  it("lets a key expire after 30, 90 or 365 days, 90 unless chosen otherwise, or never", async () => {
    const bodies: unknown[] = [];
    api({ "POST /api/keys": async (r) => (bodies.push(await r.json()), json(409, { error: "taken" })) });
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Work" })).getByLabelText("Read"));
    const expiry = within(dialog).getByRole("group", { name: "Expires after" });
    expect(within(expiry).getByLabelText("90 days")).toBeChecked();

    for (const [i, [label, days]] of ([["30 days", 30], ["1 year", 365], ["Never", undefined]] as const).entries()) {
      await userEvent.click(within(expiry).getByLabelText(label));
      await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));
      await waitFor(() => expect(bodies).toHaveLength(i + 1));
      expect(bodies[i]).toEqual({ name: "Claude", vaults: { Work: "read" }, ...(days ? { expiresInDays: days } : {}) });
      await within(dialog).findByText("taken");
    }
  });

  it("shows when a key expires", async () => {
    const soon = { ...listed, id: "k3", name: "Soon", expiresAt: "2099-01-31T09:00:00Z" };
    api({ "GET /api/keys": () => json(200, [listed, soon]) });
    renderApp("/settings/access/keys");

    expect((await screen.findByText("Laptop")).closest("li")).toHaveTextContent("doesn't expire");
    expect(row("Soon")).toHaveTextContent("expires 31 Jan 2099");
    expect(within(await menuOf("Soon")).getByRole("menuitem", { name: "Revoke…" })).toBeInTheDocument();
  });

  it("marks only the button that was used as copied", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    await createKey(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    await userEvent.click(screen.getByRole("button", { name: "Copy key" }));
    expect(screen.getByRole("button", { name: "Copy key" })).toHaveTextContent("Copied");
    expect(screen.getByRole("button", { name: "Copy command" })).toHaveTextContent(/^Copy command$/);
    expect(screen.getAllByRole("status").map((s) => s.textContent).join("")).toBe("Copied");
  });

  it("shows the new key once, with copy buttons for the key and the Claude Code line", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { router } = await createKey(queryClient);
    // While it is shown, it is only in the reveal's state: the dialog that made it is gone, and its mutation with it.
    expect(JSON.stringify(queryClient.getMutationCache().getAll().map((m) => m.state.data))).not.toContain(secret);
    const line = `claude mcp add --transport http kumbu ${window.location.origin}/mcp --header "Authorization: Bearer ${secret}"`;
    expect(screen.getByText(line)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Copy key" }));
    expect(writeText).toHaveBeenLastCalledWith(secret);
    await userEvent.click(screen.getByRole("button", { name: "Copy command" }));
    expect(writeText).toHaveBeenLastCalledWith(line);

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
    expect(await screen.findByText("Laptop")).toBeInTheDocument();
    // Neither the URL nor storage nor the client-wide caches keep it.
    expect(router.state.location.pathname + router.state.location.search + router.state.location.hash).toBe("/settings/access/keys");
    expect(JSON.stringify({ ...localStorage })).not.toContain(secret);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(secret);
    await waitFor(() => expect(JSON.stringify(queryClient.getMutationCache().getAll().map((m) => m.state.data))).not.toContain(secret));
    expect(JSON.stringify(queryClient.getQueryCache().getAll().map((q) => q.state.data))).not.toContain(secret);
  });

  it("asks once before leaving the page or closing the key unsaved", async () => {
    const { router } = await createKey();

    await navigateAway(router, "/settings/general/appearance");
    expect(screen.getByRole("alertdialog")).toHaveTextContent("You haven't saved your API key");
    await userEvent.click(screen.getByRole("button", { name: "Stay" }));
    expect(router.state.location.pathname).toBe("/settings/access/keys");

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("You haven't saved your API key");
    await userEvent.click(screen.getByRole("button", { name: "Stay" }));
    expect(screen.getByText(secret)).toBeInTheDocument();

    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await userEvent.click(screen.getByRole("button", { name: "Leave without it" }));
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
  });

  it("lets the page go without asking once the key was copied", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const { router } = await createKey();
    await userEvent.click(screen.getByRole("button", { name: "Copy key" }));
    await navigateAway(router, "/settings/general/appearance");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/general/appearance");
  });
});

describe("May publish", () => {
  const own = (name: string) => ({ name, notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", shared: false });
  const garten = { ...own("Gartenarbeit"), owner: '"Alice"', ownerUsername: "alice", level: "write", shared: true, membership: "m1" };
  const hint = "Can publish this vault's notes behind a secret link, update and withdraw them.";

  function publishing(enabled: boolean, bodies: unknown[] = []) {
    return api({
      "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true, publishEnabled: enabled }),
      "GET /api/vaults": () => json(200, [own("Work"), own("Home"), garten]),
      "POST /api/keys": async (r) => (bodies.push(await r.json()), json(409, { error: "taken" })),
    });
  }

  it("offers May publish only for owned vaults", async () => {
    publishing(true);
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    const work = within(dialog).getByRole("group", { name: "Work" });
    const shared = within(dialog).getByRole("group", { name: /^Gartenarbeit/ });
    // Not before a right is chosen.
    expect(within(work).queryByLabelText("May publish")).not.toBeInTheDocument();

    await userEvent.click(within(work).getByLabelText("Read"));
    await userEvent.click(within(shared).getByLabelText("Write"));
    expect(within(work).getByLabelText("May publish")).not.toBeChecked();
    expect(within(shared).queryByLabelText("May publish")).not.toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(hint);
  });

  it("offers no May publish for Skills", async () => {
    api({
      "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true, publishEnabled: true }),
      "GET /api/vaults": () => json(200, [own("Work"), { ...own("Skills"), kind: "skills" }]),
    });
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    const work = within(dialog).getByRole("group", { name: "Work" });
    const skills = within(dialog).getByRole("group", { name: "Skills" });
    await userEvent.click(within(work).getByLabelText("Read"));
    await userEvent.click(within(skills).getByLabelText("Read"));
    expect(within(work).getByLabelText("May publish")).toBeInTheDocument();
    expect(within(skills).queryByLabelText("May publish")).not.toBeInTheDocument();
  });

  it("sends May publish", async () => {
    const bodies: unknown[] = [];
    publishing(true, bodies);
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    const work = within(dialog).getByRole("group", { name: "Work" });
    await userEvent.click(within(work).getByLabelText("Write"));
    await userEvent.click(within(work).getByLabelText("May publish"));
    expect(within(work).getByText(hint)).toBeInTheDocument();
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Home" })).getByLabelText("Read"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));

    await waitFor(() => expect(bodies).toEqual([{ name: "Claude", vaults: { Work: "write", Home: "read" }, publish: ["Work"], expiresInDays: 90 }]));
  });

  it("drops May publish with the right", async () => {
    const bodies: unknown[] = [];
    publishing(true, bodies);
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    const work = within(dialog).getByRole("group", { name: "Work" });
    await userEvent.click(within(work).getByLabelText("Write"));
    await userEvent.click(within(work).getByLabelText("May publish"));
    await userEvent.click(within(work).getByLabelText("None"));
    expect(within(work).queryByLabelText("May publish")).not.toBeInTheDocument();
    await userEvent.click(within(work).getByLabelText("Read"));
    expect(within(work).getByLabelText("May publish")).not.toBeChecked();
    await userEvent.click(within(work).getByLabelText("None"));
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Home" })).getByLabelText("Read"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ name: "Claude", vaults: { Home: "read" }, expiresInDays: 90 });
  });

  it("hides May publish when publishing is off", async () => {
    publishing(false);
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    const work = within(dialog).getByRole("group", { name: "Work" });
    await userEvent.click(within(work).getByLabelText("Write"));
    expect(within(work).queryByLabelText("May publish")).not.toBeInTheDocument();
  });

  it("lists May publish on a key's vault line", async () => {
    api({ "GET /api/keys": () => json(200, [{ ...listed, publish: ["Work"] }]) });
    renderApp("/settings/access/keys");
    const item = (await screen.findByText("Laptop")).closest("li")!;
    expect(item).toHaveTextContent("Work: Write, may publish · Home: Read");
    expect(item).not.toHaveTextContent("Home: Read, may publish");
  });
});

describe("keys and vaults shared with the user", () => {
  const own = (name: string, extra: Record<string, unknown> = {}) => ({ name, notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", shared: false, ...extra });
  const garten = own("Gartenarbeit", { owner: '"Alice"', ownerUsername: "alice", level: "read", canWrite: false, shared: true, membership: "m1" });
  const key = (vaults: Record<string, string>) => ({ ...listed, vaults });
  const warning = /Others can write into Gartenarbeit\. An agent that reads their text and also reaches your private vaults could be talked into copying from them\. Consider a separate key for shared vaults\./;

  it("shows a capped key as acts as read", async () => {
    api({ "GET /api/vaults": () => json(200, [own("Work"), garten]), "GET /api/keys": () => json(200, [key({ Gartenarbeit: "write", Work: "write" })]) });
    renderApp("/settings/access/keys");
    const item = (await screen.findByText("Laptop")).closest("li")!;
    // Her own vault is hers: nothing caps it.
    await waitFor(() => expect(item).toHaveTextContent("Gartenarbeit: Write, acts as Read · Work: Write"));
  });

  it("caps maintain at her role, and shows a right within it as it is", async () => {
    const writer = { ...garten, level: "write", canWrite: true };
    api({ "GET /api/vaults": () => json(200, [writer]), "GET /api/keys": () => json(200, [key({ Gartenarbeit: "maintain" }), { ...key({ Gartenarbeit: "read" }), id: "k9", name: "Reader" }]) });
    renderApp("/settings/access/keys");
    const item = (await screen.findByText("Laptop")).closest("li")!;
    await waitFor(() => expect(item).toHaveTextContent("Gartenarbeit: Maintain, acts as Write"));
    expect(screen.getByText("Reader").closest("li")).toHaveTextContent("Gartenarbeit: Read");
    expect(screen.getByText("Reader").closest("li")).not.toHaveTextContent("acts as");
  });

  it("warns when one key covers a shared writable vault and a private one", async () => {
    const writable = { ...garten, level: "write", canWrite: true };
    api({ "GET /api/vaults": () => json(200, [own("Work"), own("Shared", { shared: true }), writable]), "GET /api/keys": () => json(200, []) });
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    await userEvent.click(within(within(dialog).getByRole("group", { name: /^Gartenarbeit/ })).getByLabelText("Write"));
    expect(within(dialog).queryByRole("note")).not.toBeInTheDocument();
    // Two vaults others write into, and none of hers alone: nothing private to copy from.
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Shared" })).getByLabelText("Read"));
    expect(within(dialog).queryByRole("note")).not.toBeInTheDocument();
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Work" })).getByLabelText("Read"));
    expect(within(dialog).getByRole("note")).toHaveTextContent(warning);
    expect(within(dialog).getByRole("note")).toHaveClass("text-warning");
    await userEvent.click(within(within(dialog).getByRole("group", { name: /^Gartenarbeit/ })).getByLabelText("None"));
    // Her own shared vault: others write into it too.
    expect(within(dialog).getByRole("note")).toHaveTextContent("Others can write into Shared.");
  });

  it("warns for a listed key that covers both, but not where the shared vault is read-only for everyone", async () => {
    const writable = { ...garten, level: "write", canWrite: true };
    const closing = { ...writable, name: "Beete", level: "read", canWrite: false, closingAt: "2026-11-08T10:00:00Z" };
    api({
      "GET /api/vaults": () => json(200, [own("Work"), writable, closing]),
      "GET /api/keys": () => json(200, [key({ Gartenarbeit: "write", Work: "read" }), { ...key({ Beete: "read", Work: "read" }), id: "k8", name: "Closing" }]),
    });
    renderApp("/settings/access/keys");
    await waitFor(() => expect(screen.getByText("Laptop").closest("li")).toHaveTextContent(warning));
    expect(screen.getByText("Closing").closest("li")).not.toHaveTextContent("Others can write");
  });

  it("folds a listed key's warning behind a triangle that a click or Enter unfolds, the sentence read out either way", async () => {
    const writable = { ...garten, level: "write", canWrite: true };
    api({ "GET /api/vaults": () => json(200, [own("Work"), writable]), "GET /api/keys": () => json(200, [key({ Gartenarbeit: "write", Work: "read" })]) });
    renderApp("/settings/access/keys");
    const item = (await screen.findByText("Laptop")).closest("li")!;
    const triangle = await within(item).findByRole("button", { name: "Shared and private vaults mixed" });
    const note = within(item).getByRole("note");
    // Folded: out of sight, but the triangle's description, so a screen reader still reads the sentence.
    expect(triangle).toHaveAttribute("aria-expanded", "false");
    expect(note).toHaveClass("sr-only");
    expect(triangle).toHaveAccessibleDescription(warning);
    await userEvent.click(triangle);
    expect(triangle).toHaveAttribute("aria-expanded", "true");
    expect(note).not.toHaveClass("sr-only");
    expect(note).toHaveTextContent(warning);
    triangle.focus();
    await userEvent.keyboard("{Enter}");
    expect(triangle).toHaveAttribute("aria-expanded", "false");
    expect(note).toHaveClass("sr-only");
  });

  it("lists a shared vault in the new key's dialog with its owner, and shows a right above her role as capped", async () => {
    api({ "GET /api/vaults": () => json(200, [own("Work"), garten]), "GET /api/keys": () => json(200, []) });
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    const group = within(dialog).getByRole("group", { name: /^Gartenarbeit/ });
    expect(group).toHaveTextContent('shared by "Alice" (alice)');
    // Any level may be chosen, up to maintain.
    expect(within(group).getByLabelText("Maintain")).toBeInTheDocument();
    await userEvent.click(within(group).getByLabelText("Write"));
    expect(group).toHaveTextContent("write, acts as read while you can only read Gartenarbeit");
  });
});

describe("Skills preselected for a new key", () => {
  const skillsVaults = [{ name: "Skills", notes: 0, kind: "skills" }, { name: "Work", notes: 3 }];
  const bodies: unknown[] = [];
  const withVaults = (list: unknown[]) =>
    api({
      "GET /api/vaults": () => json(200, list),
      "POST /api/keys": async (r) => (bodies.push(await r.json()), json(201, { key: secret, apiKey: { ...listed, id: "k2", name: "Claude", vaults: { Skills: "read" } } })),
    });
  const checked = (dialog: HTMLElement, vault: string) =>
    within(dialog)
      .getAllByRole("radio")
      .filter((r) => (r as HTMLInputElement).checked && within(within(dialog).getByRole("group", { name: vault })).queryAllByRole("radio").includes(r))
      .map((r) => (r as HTMLInputElement).value);

  it("preselects Skills with Read in a new key", async () => {
    bodies.length = 0;
    withVaults(skillsVaults);
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    await waitFor(() => expect(within(within(dialog).getByRole("group", { name: "Skills" })).getByLabelText("Read")).toBeChecked());
    expect(checked(dialog, "Work")).toEqual(["none"]);
    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));
    await screen.findByText(secret);
    expect(bodies).toEqual([{ name: "Claude", vaults: { Skills: "read" }, expiresInDays: 90 }]);
  });

  it("preselects by the mark, not the name", async () => {
    withVaults([{ name: "Skills", notes: 1 }, { name: "Tools", notes: 0, kind: "skills" }]);
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    await waitFor(() => expect(within(within(dialog).getByRole("group", { name: "Tools" })).getByLabelText("Read")).toBeChecked());
    expect(within(within(dialog).getByRole("group", { name: "Skills" })).getByLabelText("None")).toBeChecked();
  });

  it("leaves Skills out when set to None", async () => {
    bodies.length = 0;
    withVaults(skillsVaults);
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    await waitFor(() => expect(within(within(dialog).getByRole("group", { name: "Skills" })).getByLabelText("Read")).toBeChecked());
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Skills" })).getByLabelText("None"));
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Work" })).getByLabelText("Read"));
    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));
    await screen.findByText(secret);
    expect(bodies).toEqual([{ name: "Claude", vaults: { Work: "read" }, expiresInDays: 90 }]);
  });

  it("keeps the user's choice when the list arrives late", async () => {
    // The list is read again after the user chose (a refresh, a pending vault): her choice is not set back.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let reads = 0;
    // A changed list, as a new vault or note count makes it: unchanged data would keep its identity and not re-run anything.
    api({ "GET /api/vaults": () => json(200, [{ ...skillsVaults[0], notes: ++reads }, skillsVaults[1]]) });
    renderApp("/settings/access/keys", queryClient);
    const dialog = await openNewKey();
    const group = await within(dialog).findByRole("group", { name: "Skills" });
    await waitFor(() => expect(within(group).getByLabelText("Read")).toBeChecked());
    await userEvent.click(within(group).getByLabelText("None"));
    const before = reads;
    await act(() => queryClient.invalidateQueries({ queryKey: ["vaults"] }));
    expect(reads).toBeGreaterThan(before);
    // Let the new list reach the dialog and its effects run.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(within(group).getByLabelText("None")).toBeChecked();
  });
});

describe("Skills in the instructions", () => {
  it("sets a key to Hint only and back, a switch in its ⋯", async () => {
    const bodies: unknown[] = [];
    api({
      "GET /api/keys": () => json(200, [{ ...listed, kind: "agent", instructions: "list" }, { ...listed, id: "k2", name: "Hinted", kind: "agent", instructions: "hint" }]),
      "PUT /api/keys/k1/instructions": async (r) => (bodies.push(await r.json()), noContent()),
      "PUT /api/keys/k2/instructions": async (r) => (bodies.push(await r.json()), noContent()),
    });
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    const listing = within(await menuOf("Laptop")).getByRole("menuitemcheckbox", { name: "List skills in the instructions" });
    expect(listing).toHaveAttribute("aria-checked", "true");
    await userEvent.click(listing);
    await waitFor(() => expect(bodies).toEqual([{ mode: "hint" }]));

    const hinted = within(await menuOf("Hinted")).getByRole("menuitemcheckbox", { name: "List skills in the instructions" });
    expect(hinted).toHaveAttribute("aria-checked", "false");
    await userEvent.click(hinted);
    await waitFor(() => expect(bodies).toEqual([{ mode: "hint" }, { mode: "list" }]));
  });

  it("shows no instructions setting for a device key", async () => {
    api({ "GET /api/keys": () => json(200, [{ ...listed, id: "k5", name: "Work – Obsidian Laptop", kind: "device" }]) });
    renderApp("/settings/access/keys");
    await screen.findByText("Work – Obsidian Laptop");
    const menu = await menuOf("Work – Obsidian Laptop");
    expect(within(menu).queryByRole("menuitemcheckbox", { name: "List skills in the instructions" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "Revoke…" })).toBeInTheDocument();
  });
});

describe("Keys in a window", () => {
  it("Back with a key on show asks; Stay keeps the window and the key, Leave closes the window", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
    api({
      "POST /api/keys": () => json(201, { key: secret, apiKey: { ...listed, id: "k2", name: "Claude", vaults: { Work: "write" } } }),
    });
    const router = renderApp(["/", "/settings/access/keys"]);
    const dialog = await openNewKey();
    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Work" })).getByLabelText("Write"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));
    await screen.findByText(secret);
    expect(screen.getByText("Save the key first")).toBeInTheDocument();

    // Let the pending effects settle, so the leave guard is in place before going back.
    await act(async () => {});
    await act(() => router.navigate(-1));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("You haven't saved your API key");
    await userEvent.click(screen.getByRole("button", { name: "Stay" }));
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByText(secret)).toBeInTheDocument();

    await act(() => router.navigate(-1));
    await userEvent.click(screen.getByRole("button", { name: "Leave without it" }));
    // Leaving goes on with the blocked navigation, which renders after the click has returned.
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe("/");
  });
});

describe("May fetch from the web", () => {
  const device = { ...listed, id: "k3", name: "Obsidian on Laptop", kind: "device" };

  function fetching(curl: boolean, overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
    return api({
      "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true, curlEnabled: curl }),
      "GET /api/keys": () => json(200, [{ ...listed, kind: "agent", mayFetch: false }, device]),
      ...overrides,
    });
  }

  const fetchSwitch = { name: "May fetch from the web" };

  it("offers a switch in each agent key's ⋯, off, never for a device", async () => {
    fetching(true);
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    expect(await within(await menuOf("Laptop")).findByRole("menuitemcheckbox", fetchSwitch)).toHaveAttribute("aria-checked", "false");
    await userEvent.keyboard("{Escape}");
    expect(within(await menuOf("Obsidian on Laptop")).queryByRole("menuitemcheckbox", fetchSwitch)).not.toBeInTheDocument();
  });

  it("offers no switch where the server doesn't fetch", async () => {
    fetching(false);
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    const menu = await menuOf("Laptop");
    expect(within(menu).getByRole("menuitem", { name: "Revoke…" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitemcheckbox", fetchSwitch)).not.toBeInTheDocument();
  });

  it("switches it at once, without a new key", async () => {
    const bodies: unknown[] = [];
    fetching(true, { "PUT /api/keys/k1/fetch": async (r) => (bodies.push(await r.json()), noContent()) });
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    await userEvent.click(await within(await menuOf("Laptop")).findByRole("menuitemcheckbox", fetchSwitch));
    await waitFor(() => expect(bodies).toEqual([{ mayFetch: true }]));
  });

  it("reads the list again after a refusal, which may have switched it off", async () => {
    let reads = 0;
    fetching(true, {
      "GET /api/keys": () => (reads++, json(200, [{ ...listed, kind: "agent", mayFetch: reads === 1 }])),
      "PUT /api/keys/k1/fetch": () => json(409, { error: "This key can't be given your saved sites." }),
    });
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    await userEvent.click(await within(await menuOf("Laptop")).findByRole("menuitemcheckbox", fetchSwitch));
    expect(await screen.findByText("This key can't be given your saved sites.")).toBeInTheDocument();
    await waitFor(() => expect(reads).toBe(2));
  });

  it("shows the server's refusal above the list", async () => {
    fetching(true, { "PUT /api/keys/k1/fetch": () => json(403, { error: "Confirm your password first." }) });
    renderApp("/settings/access/keys");
    await screen.findByText("Laptop");
    await userEvent.click(await within(await menuOf("Laptop")).findByRole("menuitemcheckbox", fetchSwitch));
    expect(await screen.findByText("Confirm your password first.")).toBeInTheDocument();
  });

  it("brings the key the refusal links to into view, focused", async () => {
    fetching(true);
    renderApp("/settings/access/keys#key-k1");
    const item = (await screen.findByText("Laptop")).closest("li")!;
    await waitFor(() => expect(item).toHaveFocus());
    expect(item).toHaveAttribute("id", "key-k1");
  });

  it("is off in a new key unless switched on", async () => {
    const bodies: unknown[] = [];
    fetching(true, { "POST /api/keys": async (r) => (bodies.push(await r.json()), json(409, { error: "taken" })) });
    renderApp("/settings/access/keys");
    const dialog = await openNewKey();
    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Work" })).getByLabelText("Read"));
    const fetchSwitch = await within(dialog).findByRole("switch", { name: "May fetch from the web" });
    expect(fetchSwitch).not.toBeChecked();
    await userEvent.click(fetchSwitch);
    await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));
    await waitFor(() => expect(bodies).toEqual([{ name: "Claude", vaults: { Work: "read" }, expiresInDays: 90, mayFetch: true }]));
  });
});

describe("Not for AI (ADR 0144)", () => {
  const own = (name: string, extra: Record<string, unknown> = {}) => ({ name, notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", shared: false, ...extra });
  const sentence = "Home is marked Not for AI. This access lets an agent read it all the same.";

  it("folds the warning for a listed key on a vault marked Not for AI behind a triangle, by the owner or for herself", async () => {
    api({
      "GET /api/vaults": () => json(200, [own("Work"), own("Home", { notForAi: true }), own("Garden", { notForAiMine: true, level: "read" })]),
      "GET /api/keys": () => json(200, [listed, { ...listed, id: "k2", name: "Garden bot", vaults: { Garden: "read" } }, { ...listed, id: "k3", name: "Work only", vaults: { Work: "read" } }]),
    });
    renderApp("/settings/access/keys");
    const item = (await screen.findByText("Laptop")).closest("li")!;
    const triangle = await within(item).findByRole("button", { name: "Vault marked Not for AI" });
    expect(triangle).toHaveAccessibleDescription(sentence);
    await userEvent.click(triangle);
    expect(within(item).getByRole("note")).toHaveTextContent(sentence);
    expect(await within(screen.getByText("Garden bot").closest("li")!).findByRole("button", { name: "Vault marked Not for AI" })).toBeInTheDocument();
    expect(within(screen.getByText("Work only").closest("li")!).queryByRole("button", { name: "Vault marked Not for AI" })).not.toBeInTheDocument();
  });

  it("warns nowhere for a device's key: Obsidian syncs files, it is no agent", async () => {
    api({
      "GET /api/vaults": () => json(200, [own("Work"), own("Home", { notForAi: true })]),
      "GET /api/keys": () => json(200, [{ ...listed, kind: "device" }]),
    });
    renderApp("/settings/access/keys");
    const item = (await screen.findByText("Laptop")).closest("li")!;
    await waitFor(() => expect(item).toHaveTextContent("Home"));
    expect(within(item).queryByRole("button", { name: "Vault marked Not for AI" })).not.toBeInTheDocument();
  });
});
