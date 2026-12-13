// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { timeText } from "../components/Sheet";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";

const url = "https://kumbu.example/mcp/c/Zk3-very-long-connection-token-Qw81Xp0Lm92Ab34Cd56Ef78";
const vaults = [
  { name: "Arbeit", notes: 3 },
  { name: "Home", notes: 1 },
];
const base = {
  id: "c1",
  name: "Work",
  url,
  vaults: { Arbeit: "write" },
  actsAs: {} as Record<string, string>,
  createdAt: "2026-10-01T09:00:00Z",
  lastUsedAt: null as string | null,
  expiresAt: null as string | null,
  revokedAt: null as string | null,
  state: "connected",
  reason: null as string | null,
  client: { name: "Claude", host: "claude.ai", verified: true } as { name: string; host: string; verified: boolean } | null,
  publish: [] as string[],
};

function api(
  connections: unknown[] = [],
  overrides: Record<string, (r: Request) => Response | Promise<Response>> = {},
) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, vaults),
    "GET /api/keys": () => json(200, []),
    "GET /api/connections": () => json(200, connections),
    ...overrides,
  });
}

const row = (name: string) => screen.getByRole("listitem", { name });

/** The row's ⋯, opened, once the row is there. */
async function menuOf(name: string) {
  await screen.findByRole("listitem", { name });
  await userEvent.click(within(row(name)).getByRole("button", { name: `Actions for ${name}` }));
  return screen.getByRole("menu");
}

const changeRights = async () => userEvent.click(within(await menuOf("Work")).getByRole("menuitem", { name: "Change rights…" }));
const revoke = async () => userEvent.click(within(await menuOf("Work")).getByRole("menuitem", { name: "Revoke…" }));

const gets = (fetch: ReturnType<typeof api>) => fetch.mock.calls.filter(([r]) => r.method === "GET" && new URL(r.url).pathname === "/api/connections").length;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  useSession.getState().reset();
});

describe("Connections", () => {
  it("creates a connection and shows its connector URL with instructions", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const bodies: unknown[] = [];
    api([], { "POST /api/connections": async (r) => (bodies.push(await r.json()), json(201, { ...base, state: "waiting", client: null })) });
    renderApp("/settings/access/apps");

    expect(within(await screen.findByRole("dialog", { name: "Settings" })).getByRole("tablist", { name: "Access" })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Connect an app" }));
    const dialog = screen.getByRole("dialog", { name: "Connect an app" });
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("placeholder", "e.g. Work");
    expect(within(dialog).getByText("Claude")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Name"), "Work");
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Arbeit" })).getByLabelText("Write"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Connect app" }));

    expect(await screen.findByText(url)).toBeInTheDocument();
    expect(bodies).toEqual([{ name: "Work", vaults: { Arbeit: "write" }, expiresInDays: 90 }]);
    expect(screen.getByText("Connector URL")).toBeInTheDocument();
    expect(screen.getByText("1. In claude.ai: Settings → Connectors → Add custom connector.")).toBeInTheDocument();
    expect(screen.getByText("2. Paste this URL. Leave client ID and secret empty.")).toBeInTheDocument();
    expect(screen.getByText("3. Tip: name the connector like this connection, e.g. 'Kumbu Work'.")).toBeInTheDocument();
    expect(screen.getByText("Other apps: add a remote MCP server with this URL; it signs in with OAuth.")).toBeInTheDocument();
    expect(screen.getByText("The address is not a secret: it only says which connection is meant. Access needs your consent in Kumbu².")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenLastCalledWith(url);
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText("Connector URL")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Connect an app" })).toBeInTheDocument();
  });

  it("needs a name and at least one vault with a right", async () => {
    api();
    renderApp("/settings/access/apps");
    await userEvent.click(await screen.findByRole("button", { name: "Connect an app" }));
    const dialog = screen.getByRole("dialog", { name: "Connect an app" });
    const create = within(dialog).getByRole("button", { name: "Connect app" });
    expect(create).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Name"), "x");
    expect(create).toBeDisabled();
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Home" })).getByLabelText("Read"));
    expect(create).toBeEnabled();
  });

  it("sorts the connections newest first or by least recent use, the revoked and expired ones within the history", async () => {
    const made = (day: number) => `2026-10-0${day}T09:00:00Z`;
    api([
      { ...base, id: "a", name: "Alpha", createdAt: made(1), lastUsedAt: "2026-10-20T09:00:00Z" },
      { ...base, id: "b", name: "Bravo", createdAt: made(2), state: "revoked", reason: "revoked", lastUsedAt: "2026-10-15T09:00:00Z" },
      { ...base, id: "c", name: "Charlie", createdAt: made(3), lastUsedAt: null, state: "waiting", client: null },
      { ...base, id: "d", name: "Delta", createdAt: made(4), lastUsedAt: "2026-10-03T09:00:00Z" },
      { ...base, id: "e", name: "Echo", createdAt: made(5), state: "expired", lastUsedAt: null, expiresAt: "2026-10-02T09:00:00Z" },
      { ...base, id: "f", name: "Foxtrot", createdAt: made(6), lastUsedAt: null },
    ]);
    renderApp("/settings/access/apps");
    await screen.findByText("Alpha");
    const region = screen.getByRole("region", { name: "Apps" });
    const names = () => within(region).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"));
    await userEvent.click(within(region).getByRole("button", { name: "2 revoked or expired ›" }));

    expect(names()).toEqual(["Foxtrot", "Delta", "Charlie", "Alpha", "Echo", "Bravo"]);
    await userEvent.selectOptions(within(region).getByRole("combobox", { name: "Sort apps" }), "Least recently used");
    expect(names()).toEqual(["Charlie", "Foxtrot", "Delta", "Alpha", "Echo", "Bravo"]);
  });

  it("lists states with their reasons", async () => {
    api([
      { ...base, id: "a", name: "Waiting one", state: "waiting", client: null },
      { ...base, id: "b", name: "Live one", lastUsedAt: "2026-10-05T09:00:00Z", expiresAt: "2099-01-31T09:00:00Z" },
      { ...base, id: "c", name: "Stale one", state: "needs_reconnect", reason: "rights_changed", client: { name: "Claude", host: "claude.ai", verified: false } },
      { ...base, id: "d", name: "Gone one", state: "revoked", reason: "refresh_reused", revokedAt: "2026-10-06T09:00:00Z" },
      { ...base, id: "e", name: "Old one", state: "expired", expiresAt: "2026-10-02T09:00:00Z" },
    ]);
    renderApp("/settings/access/apps");
    await screen.findByText("Waiting one");
    const region = screen.getByRole("region", { name: "Apps" });
    // What needs doing comes first.
    expect(within(region).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"))).toEqual(["Stale one", "Waiting one", "Live one"]);

    const waiting = row("Waiting one");
    expect(waiting).toHaveTextContent("Waiting for the app");
    expect(waiting).toHaveTextContent("never used · doesn't expire");
    expect(waiting).not.toHaveTextContent(url);

    const live = row("Live one");
    // Connected goes without saying.
    expect(live).not.toHaveTextContent("Connected");
    expect(live).toHaveTextContent("Claude · claude.ai");
    expect(live).not.toHaveTextContent("self-registered");
    expect(live).toHaveTextContent("Arbeit: Write");
    expect(live).toHaveTextContent(`Created 1 Oct 2026 · last used ${timeText("2026-10-05T09:00:00Z")} · expires 31 Jan 2099`);

    const stale = row("Stale one");
    expect(stale).toHaveTextContent("Claude · claude.ai · self-registered");
    expect(within(stale).getByText("Needs reconnect")).toHaveClass("text-warning");
    expect(stale).toHaveTextContent("Its rights were changed; use Reconnect in the app");

    expect(screen.queryByText("Gone one")).not.toBeInTheDocument();
    await userEvent.click(within(region).getByRole("button", { name: "2 revoked or expired ›" }));
    const gone = row("Gone one");
    expect(gone).toHaveTextContent("revoked 6 Oct 2026: a token was used twice, which can mean it was stolen");
    expect(gone).not.toHaveTextContent("Needs reconnect");
    expect(within(gone).queryByRole("button", { name: /Actions for/ })).not.toBeInTheDocument();
    expect(row("Old one")).toHaveTextContent("expired 2 Oct 2026");
  });

  it("copies an app's address from its ⋯, and says when it couldn't", async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("denied"));
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    api([base]);
    renderApp("/settings/access/apps");
    const menu = await menuOf("Work");
    expect([...menu.querySelectorAll('[role^="menuitem"]')].map((i) => i.textContent)).toEqual(["Copy address", "Change rights…", "List skills in the instructions", "Revoke…"]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Copy address" }));
    expect(writeText).toHaveBeenLastCalledWith(url);
    expect(screen.queryByText("The address couldn't be copied.")).not.toBeInTheDocument();

    await userEvent.click(within(await menuOf("Work")).getByRole("menuitem", { name: "Copy address" }));
    expect(await screen.findByText("The address couldn't be copied.")).toBeInTheDocument();
  });

  it.each([
    ["revoked", "you revoked it"],
    ["vault_deleted", "its vaults were deleted"],
    ["sharing_ended", "the vaults shared with you are no longer shared"],
    ["password_changed", "your password was changed"],
    ["recovery", "your account was recovered"],
    ["deactivated", "your account was deactivated"],
    ["refresh_reused", "a token was used twice, which can mean it was stolen"],
    ["code_reused", "a sign-in code was used twice"],
    ["client_revoked", "the app disconnected"],
    ["rights_changed", "its rights were changed"],
    ["rekeyed", "a vault was re-encrypted"],
    ["private_strip", "private Zotero parts of a vault couldn't be removed"],
  ])("explains the reason %s", async (reason, text) => {
    api([{ ...base, state: "revoked", reason, revokedAt: "2026-10-06T09:00:00Z" }]);
    renderApp("/settings/access/apps");
    await userEvent.click(await screen.findByRole("button", { name: "1 revoked or expired ›" }));
    expect(row("Work")).toHaveTextContent(`revoked 6 Oct 2026: ${text}`);
  });

  it("changing rights says the app has to reconnect", async () => {
    const bodies: unknown[] = [];
    const fetch = api([base], {
      "PUT /api/connections/c1/vaults": async (r) => (bodies.push(await r.json()), json(200, { ...base, vaults: { Home: "read" }, state: "needs_reconnect", reason: "rights_changed" })),
    });
    renderApp("/settings/access/apps");
    await changeRights();
    const dialog = screen.getByRole("dialog", { name: "Change rights" });
    expect(dialog).toHaveTextContent("The app has to reconnect after this.");
    expect(within(within(dialog).getByRole("group", { name: "Arbeit" })).getByLabelText("Write")).toBeChecked();
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Arbeit" })).getByLabelText("None"));
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Home" })).getByLabelText("Read"));
    const before = gets(fetch);
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(bodies).toEqual([{ vaults: { Home: "read" } }]));
    await waitFor(() => expect(gets(fetch)).toBe(before + 1));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change rights" })).not.toBeInTheDocument());
  });

  it("shows maintain in the list, and keeps it when the rights are saved unchanged", async () => {
    const bodies: unknown[] = [];
    api([{ ...base, vaults: { Arbeit: "maintain", Home: "read" } }], { "PUT /api/connections/c1/vaults": async (r) => (bodies.push(await r.json()), noContent()) });
    renderApp("/settings/access/apps");
    const item = (await screen.findByText("Work")).closest("li")!;
    expect(item).toHaveTextContent("Arbeit: Maintain · Home: Read");

    await changeRights();
    const dialog = screen.getByRole("dialog", { name: "Change rights" });
    expect(within(within(dialog).getByRole("group", { name: "Arbeit" })).getByLabelText("Maintain")).toBeChecked();
    expect(dialog).toHaveTextContent("Maintain also changes the vault's structure: the board's columns, checkpoints. The app has to reconnect after this.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(bodies).toEqual([{ vaults: { Arbeit: "maintain", Home: "read" } }]));
  });

  it("revoking asks first", async () => {
    let calls = 0;
    const fetch = api([base], { "DELETE /api/connections/c1": () => (calls++, noContent()) });
    renderApp("/settings/access/apps");
    await revoke();
    const confirm = screen.getByRole("alertdialog");
    expect(confirm).toHaveTextContent("Revoke Work?");
    expect(confirm).toHaveTextContent("The app loses access at once. Its address can't be used again; make a new connection instead.");
    await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(calls).toBe(0);

    const before = gets(fetch);
    await revoke();
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(calls).toBe(1));
    await waitFor(() => expect(gets(fetch)).toBe(before + 1));
  });

  it("keeps nothing in browser storage", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    api([], { "POST /api/connections": () => json(201, { ...base, state: "waiting", client: null }) });
    renderApp("/settings/access/apps", queryClient);
    await userEvent.click(await screen.findByRole("button", { name: "Connect an app" }));
    const dialog = screen.getByRole("dialog", { name: "Connect an app" });
    await userEvent.type(within(dialog).getByLabelText("Name"), "Work");
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Arbeit" })).getByLabelText("Read"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Connect app" }));
    await screen.findByText(url);

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    await waitFor(() => expect(queryClient.getMutationCache().getAll().filter((m) => m.state.data !== undefined)).toEqual([]));
  });
});

describe("May publish of a connection", () => {
  const session = () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true, publishEnabled: true });

  it("sends May publish for a new connection", async () => {
    const bodies: unknown[] = [];
    api([], { "GET /api/session": session, "POST /api/connections": async (r) => (bodies.push(await r.json()), json(201, { ...base, state: "waiting", client: null })) });
    renderApp("/settings/access/apps");
    await userEvent.click(await screen.findByRole("button", { name: "Connect an app" }));
    const dialog = screen.getByRole("dialog", { name: "Connect an app" });
    await userEvent.type(within(dialog).getByLabelText("Name"), "Work");
    const arbeit = within(dialog).getByRole("group", { name: "Arbeit" });
    await userEvent.click(within(arbeit).getByLabelText("Read"));
    await userEvent.click(within(arbeit).getByLabelText("May publish"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Connect app" }));

    await waitFor(() => expect(bodies).toEqual([{ name: "Work", vaults: { Arbeit: "read" }, publish: ["Arbeit"], expiresInDays: 90 }]));
  });

  it("edits May publish of a connection", async () => {
    const bodies: unknown[] = [];
    api([{ ...base, vaults: { Arbeit: "write", Home: "read" }, publish: ["Arbeit"] }], {
      "GET /api/session": session,
      "PUT /api/connections/c1/vaults": async (r) => (bodies.push(await r.json()), noContent()),
    });
    renderApp("/settings/access/apps");
    const item = await screen.findByRole("listitem", { name: "Work" });
    expect(item).toHaveTextContent("Arbeit: Write, may publish · Home: Read");
    expect(item).not.toHaveTextContent("Home: Read, may publish");

    // Saved unchanged, the right is sent back: without it the server would take it away.
    await changeRights();
    let dialog = screen.getByRole("dialog", { name: "Change rights" });
    expect(within(within(dialog).getByRole("group", { name: "Arbeit" })).getByLabelText("May publish")).toBeChecked();
    expect(within(within(dialog).getByRole("group", { name: "Home" })).getByLabelText("May publish")).not.toBeChecked();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toEqual([{ vaults: { Arbeit: "write", Home: "read" }, publish: ["Arbeit"] }]));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change rights" })).not.toBeInTheDocument());

    await changeRights();
    dialog = screen.getByRole("dialog", { name: "Change rights" });
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Arbeit" })).getByLabelText("May publish"));
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Home" })).getByLabelText("May publish"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toEqual({ vaults: { Arbeit: "write", Home: "read" }, publish: ["Home"] });
  });
});

describe("May publish while publishing is off", () => {
  it("sends a connection's May publish back unchanged while its box is hidden", async () => {
    const bodies: unknown[] = [];
    api([{ ...base, vaults: { Arbeit: "write" }, publish: ["Arbeit"] }], {
      "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true, publishEnabled: false }),
      "PUT /api/connections/c1/vaults": async (r) => (bodies.push(await r.json()), noContent()),
    });
    renderApp("/settings/access/apps");
    await changeRights();
    const dialog = screen.getByRole("dialog", { name: "Change rights" });
    expect(within(dialog).queryByLabelText("May publish")).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toEqual([{ vaults: { Arbeit: "write" }, publish: ["Arbeit"] }]));
  });
});

describe("connections and vaults shared with the user", () => {
  it("shows a capped connection as acts as read, and warns that it also reaches a private vault", async () => {
    const shared = [
      { name: "Arbeit", notes: 3, embeddings: "internal", pending: false, canWrite: true, level: "owner", shared: false },
      { name: "Gartenarbeit", notes: 2, embeddings: "internal", pending: false, canWrite: false, level: "read", owner: '"Alice"', shared: true, membership: "m1" },
    ];
    api([{ ...base, vaults: { Arbeit: "write", Gartenarbeit: "write" } }], { "GET /api/vaults": () => json(200, shared) });
    renderApp("/settings/access/apps");
    const item = await screen.findByRole("listitem", { name: "Work" });
    await waitFor(() => expect(item).toHaveTextContent("Arbeit: Write · Gartenarbeit: Write, acts as Read"));
    expect(within(item).getByRole("note")).toHaveTextContent("Others can write into Gartenarbeit.");
  });

  const garden = [
    { name: "Arbeit", notes: 3, embeddings: "internal", pending: false, canWrite: true, level: "owner", shared: false },
    { name: "Gartenarbeit", notes: 2, embeddings: "internal", pending: false, canWrite: false, level: "read", owner: '"Alice"', shared: true, membership: "m1" },
  ];
  // As the server sends it: the stored right in `vaults`, and in `actsAs` what it acts as where her role caps it.
  const capped = { ...base, vaults: { Gartenarbeit: "write" }, actsAs: { Gartenarbeit: "read" } };

  it('a capped connection reads "Gartenarbeit: Write, acts as Read"', async () => {
    api([capped], { "GET /api/vaults": () => json(200, garden) });
    renderApp("/settings/access/apps");
    const item = await screen.findByRole("listitem", { name: "Work" });
    await waitFor(() => expect(within(item).getByText("Gartenarbeit: Write, acts as Read")).toBeInTheDocument());
  });

  it("changing rights starts from the stored right, so an unrelated save keeps write", async () => {
    const bodies: unknown[] = [];
    api([capped], {
      "GET /api/vaults": () => json(200, garden),
      "PUT /api/connections/c1/vaults": async (r) => (bodies.push(await r.json()), json(200, { ...capped, vaults: { Arbeit: "read", Gartenarbeit: "write" } })),
    });
    renderApp("/settings/access/apps");
    await changeRights();
    const dialog = screen.getByRole("dialog", { name: "Change rights" });
    await waitFor(() => expect(within(within(dialog).getByRole("group", { name: /Gartenarbeit/ })).getByLabelText("Write")).toBeChecked());
    await userEvent.click(within(within(dialog).getByRole("group", { name: "Arbeit" })).getByLabelText("Read"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(bodies).toEqual([{ vaults: { Arbeit: "read", Gartenarbeit: "write" } }]));
  });
});

describe("Skills preselected for a new connection", () => {
  it("preselects Skills in a new connection", async () => {
    const bodies: unknown[] = [];
    api([], {
      "GET /api/vaults": () => json(200, [{ name: "Skills", notes: 0, kind: "skills" }, ...vaults]),
      "POST /api/connections": async (r) => (bodies.push(await r.json()), json(201, { ...base, state: "waiting", client: null })),
    });
    renderApp("/settings/access/apps");
    await userEvent.click(await screen.findByRole("button", { name: "Connect an app" }));
    const dialog = screen.getByRole("dialog", { name: "Connect an app" });
    await waitFor(() => expect(within(within(dialog).getByRole("group", { name: "Skills" })).getByLabelText("Read")).toBeChecked());
    expect(within(within(dialog).getByRole("group", { name: "Arbeit" })).getByLabelText("None")).toBeChecked();
    await userEvent.type(within(dialog).getByLabelText("Name"), "Work");
    await userEvent.click(within(dialog).getByRole("button", { name: "Connect app" }));
    await screen.findByText(url);
    expect(bodies).toEqual([{ name: "Work", vaults: { Skills: "read" }, expiresInDays: 90 }]);
  });
});

describe("Skills in the instructions", () => {
  it("sets a connection to Hint only", async () => {
    const bodies: unknown[] = [];
    api([{ ...base, instructions: "list" }], { "PUT /api/connections/c1/instructions": async (r) => (bodies.push(await r.json()), noContent()) });
    renderApp("/settings/access/apps");
    const listing = within(await menuOf("Work")).getByRole("menuitemcheckbox", { name: "List skills in the instructions" });
    expect(listing).toHaveAttribute("aria-checked", "true");
    await userEvent.click(listing);
    await waitFor(() => expect(bodies).toEqual([{ mode: "hint" }]));
  });
});

describe("May fetch from the web", () => {
  const session = (curl: boolean) => () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true, curlEnabled: curl });

  it("offers a switch per connection, off, and switches it without a reconnect", async () => {
    const bodies: unknown[] = [];
    api([{ ...base, mayFetch: false }], {
      "GET /api/session": session(true),
      "PUT /api/connections/c1/fetch": async (r) => (bodies.push(await r.json()), noContent()),
    });
    renderApp("/settings/access/apps");
    const fetchSwitch = await within(await menuOf("Work")).findByRole("menuitemcheckbox", { name: "May fetch from the web" });
    expect(fetchSwitch).toHaveAttribute("aria-checked", "false");
    await userEvent.click(fetchSwitch);
    await waitFor(() => expect(bodies).toEqual([{ mayFetch: true }]));
  });

  it("offers no switch where the server doesn't fetch", async () => {
    api([{ ...base, mayFetch: false }], { "GET /api/session": session(false) });
    renderApp("/settings/access/apps");
    const menu = await menuOf("Work");
    expect(within(menu).getByRole("menuitem", { name: "Revoke…" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitemcheckbox", { name: "May fetch from the web" })).not.toBeInTheDocument();
  });

  it("brings the connection the refusal links to into view, focused", async () => {
    api([{ ...base, mayFetch: false }], { "GET /api/session": session(true) });
    renderApp("/settings/access/apps#app-c1");
    const item = await screen.findByRole("listitem", { name: "Work" });
    await waitFor(() => expect(item).toHaveFocus());
    expect(item).toHaveAttribute("id", "app-c1");
  });
});
