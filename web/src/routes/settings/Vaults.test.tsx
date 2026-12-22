// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_CHOICE, type OfflineChoice } from "eidolon-core/store/choice";
import type { SealedMirror } from "eidolon-core/store/mirror";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { useDiscreet } from "../../discreet/state";
import { useOfflineCopy } from "../../offline/copy";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../../test/app";
import { serveEmojis } from "../../test/emoji";

const contact = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../offline/mode", async (original) => ({ ...(await original<typeof import("../../offline/mode")>()), contact }));

const MB = 1024 ** 2;
const own = (name: string, id: string, notes: number, more: object = {}) => ({ id, name, notes, embeddings: "internal", level: "owner", canWrite: true, shared: false, pending: false, ...more });
const listed = [
  own("Work", "v-work", 3, { members: 2, shared: true }),
  own("Diary", "v-diary", 1),
  { id: "v-garden", name: "Garden", notes: 5, embeddings: "internal", level: "read", canWrite: false, shared: true, pending: false, owner: "Alice", ownerUsername: "alice", membership: "m1" },
];
const none = { apiKeys: [], connections: [], shares: [], members: [] };

function api(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, listed),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 3 * MB, limit: 2048 * MB, vaults: { "v-work": 2 * MB, "v-diary": MB } }),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "Europe/Vienna" }),
    "GET /api/keys": () => json(200, []),
    "GET /api/connections": () => json(200, []),
    "GET /api/dav-shares": () => json(200, { enabled: true, shares: [] }),
    ...overrides,
  });
}

/** An open copy on this device that keeps `choice`'s vaults and holds none yet. */
function copy(choice: Partial<OfflineChoice> = {}) {
  const mirror = {
    locked: false,
    choice: { ...DEFAULT_CHOICE, ...choice },
    vault: () => undefined,
    held: () => [],
    async choose(change: (c: OfflineChoice) => OfflineChoice) {
      mirror.choice = change(mirror.choice);
      return mirror.choice;
    },
  };
  useOfflineCopy.getState().set({ copy: "c1", user: "u1", slot: { id: "s1", token: "tok-ada" } } as never, mirror as unknown as SealedMirror);
  return mirror;
}

// The window's: the app behind it shows the same list at /.
const list = async () => within(await screen.findByRole("dialog", { name: "Settings" })).findByRole("region", { name: "Your vaults" });
const row = async (name: string) => within(await list()).findByRole("row", { name });
const cells = (r: HTMLElement) => within(r).getAllByRole("cell").map((c) => c.textContent);

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.scheme;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
  useOfflineCopy.getState().clear();
  useDiscreet.setState({ gone: new Set(), names: new Set() });
});

describe("Settings › Vaults: the Vaults list (UX package spec §11.4)", () => {
  it("is a table: Vault, Notes, Size, Search, On this device, Shared; a vault shared with her names its owner", async () => {
    api();
    useEditor.setState({ activeVault: "Diary" });
    renderApp("/settings/vaults");
    const work = await row("Work");
    expect(within(await list()).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Vault", "Notes", "Size", "Search", "On this device", "Shared", "Actions"]);
    await waitFor(() => expect(cells(work).slice(0, 6)).toEqual(["WorkShared by you", "3", "2 MB", "Built-in", "Online only", "2 people"]));
    expect(cells(await row("Diary")).slice(0, 6)).toEqual(["Diaryopen now", "1", "1 MB", "Built-in", "Online only", ""]);
    expect(cells(await row("Garden")).slice(0, 6)).toEqual(["GardenShared with youfrom Alice (alice)", "5", "", "Built-in", "Online only", ""]);
  });

  it("says until when indexing is paused, and how much is left", async () => {
    const held = { embeddings: "tensorx", queued: 1234, indexingHeld: "budget", indexingRenews: "2027-01-01" };
    api({ "GET /api/vaults": () => json(200, [own("Work", "v-work", 3, held), own("Slow", "v-slow", 1, { embeddings: "tensorx", queued: 2, indexingHeld: "rate" })]) });
    renderApp("/settings/vaults");
    await waitFor(async () => expect(cells(await row("Work"))[3]).toBe("tensorxIndexing paused until 1 January: 1,234 left"));
    expect(cells(await row("Slow"))[3]).toBe("tensorxEmbedding: 2 notes left");
  });

  it("says how many notes are left while a vault is embedded anew, and reads the list again until none are", async () => {
    let queued = 1234;
    api({ "GET /api/vaults": () => json(200, [own("Work", "v-work", 3, { embeddings: "tensorx-byok", queued }), own("Diary", "v-diary", 1)]) });
    renderApp("/settings/vaults");
    await waitFor(async () => expect(cells(await row("Work"))[3]).toBe("TensorXEmbedding: 1,234 notes left"));
    expect((await row("Diary")).querySelector("[data-embedding]")).toBeNull();
    queued = 0;
    await waitFor(async () => expect(cells(await row("Work"))[3]).toBe("TensorX"), { timeout: 15000 });
  }, 20000);

  it("the header: Your vaults, the total of the limit with why in its tooltip, and New vault…", async () => {
    api();
    renderApp("/settings/vaults");
    const region = await list();
    expect(within(region).getByRole("heading", { name: "Your vaults" })).toBeInTheDocument();
    const total = await within(region).findByText("3 MB used · 2 GB limit");
    expect(total).toHaveAttribute("title", expect.stringContaining("Vaults you share count against you, whoever writes in them."));
    expect(total).toHaveAccessibleDescription(expect.stringContaining("Vaults shared with you count against their owner."));
    await userEvent.click(within(region).getByRole("button", { name: "New vault…" }));
    expect(screen.getByRole("dialog", { name: "New vault" })).toBeInTheDocument();
  });

  it("lists her favourite vaults first, starred, in the order she added them", async () => {
    api({
      "GET /api/account/favourites": () =>
        json(200, {
          favourites: [
            { kind: "vault", vault: "Garden", added: "2026-12-01T10:00:00Z" },
            { kind: "note", vault: "Work", path: "a.md", added: "2026-12-02T10:00:00Z" },
            { kind: "vault", vault: "Diary", added: "2026-12-03T10:00:00Z" },
          ],
          version: "v1",
        }),
    });
    renderApp("/settings/vaults");
    await row("Work");
    const region = await list();
    await waitFor(() => expect(within(region).getAllByRole("row").slice(1).map((r) => r.getAttribute("aria-label"))).toEqual(["Garden", "Diary", "Work"]));
    expect(within(await row("Garden")).getByText("Favourite:")).toHaveClass("sr-only");
    expect(within(await row("Work")).queryByText("Favourite:")).toBeNull();
  });

  it("lists her own vaults before those shared with her, each kind marked (ADR 0174)", async () => {
    api({ "GET /api/vaults": () => json(200, [listed[2], ...listed.slice(0, 2)]) });
    renderApp("/settings/vaults");
    await row("Work");
    const region = await list();
    expect(within(region).getAllByRole("row").slice(1).map((r) => r.getAttribute("aria-label"))).toEqual(["Work", "Diary", "Garden"]);
    expect(within(await row("Garden")).getByText("Shared with you")).toHaveClass("sr-only");
    expect((await row("Garden")).querySelector("[data-vault-kind]")).toHaveClass("text-kind-shared");
    expect((await row("Diary")).querySelector("[data-vault-kind]")).toBeNull();
  });

  it("shows 18+ beside a vault its owner marked adult, and none beside the others (ADR 0186)", async () => {
    api({ "GET /api/vaults": () => json(200, [{ ...listed[0], adult: true }, ...listed.slice(1)]) });
    renderApp("/settings/vaults");
    await row("Work");
    expect(within(await row("Work")).getByText("18+")).toBeInTheDocument();
    expect(within(await row("Work")).getByText("Adult vault")).toHaveClass("sr-only");
    expect(within(await row("Diary")).queryByText("18+")).toBeNull();
  });

  it("shows her icon before a vault's name, and nothing before one without", async () => {
    api({ "GET /api/account/vault-icons": () => json(200, { icons: { Garden: "🌱" } }) });
    renderApp("/settings/vaults");
    await waitFor(async () => expect(within(await row("Garden")).getByText("🌱")).toHaveAttribute("aria-hidden"));
    expect((await row("Work")).querySelector("[data-vault-icon]")).toBeNull();
  });

  it("has More vaults… beside New vault…, which asks for the PIN", async () => {
    api();
    renderApp("/settings/vaults");
    const region = await list();
    await userEvent.click(within(region).getByRole("button", { name: "More vaults…" }));
    expect(screen.getByRole("dialog", { name: "More vaults" })).toBeInTheDocument();
  });

  it("says no limit where there is none, and has a search", async () => {
    api({ "GET /api/account/storage": () => json(200, { used: 190_000_000, limit: null, vaults: {} }) });
    renderApp("/settings/vaults");
    expect(await within(await list()).findByText("181.2 MB used · no limit")).toBeInTheDocument();
    await userEvent.type(within(await list()).getByRole("searchbox", { name: "Search vaults" }), "dia");
    expect(within(await list()).getAllByRole("row").slice(1).map((r) => r.getAttribute("aria-label"))).toEqual(["Diary"]);
  });

  it("sorts by Notes and by Size", async () => {
    api();
    renderApp("/settings/vaults");
    await row("Work");
    const region = await list();
    const names = () => within(region).getAllByRole("row").slice(1).map((r) => r.getAttribute("aria-label"));
    const size = within(region).getByRole("columnheader", { name: "Size" });
    await userEvent.click(within(size).getByRole("button"));
    await userEvent.click(within(size).getByRole("button"));
    expect(names()).toEqual(["Work", "Diary", "Garden"]);
    await userEvent.click(within(within(region).getByRole("columnheader", { name: "Notes" })).getByRole("button"));
    expect(names()).toEqual(["Diary", "Work", "Garden"]);
    expect(within(region).getByRole("columnheader", { name: "Vault" })).not.toHaveAttribute("aria-sort");
  });

  it("marks the open vault, and has no Re-encrypt or Delete in its rows any more", async () => {
    api();
    useEditor.setState({ activeVault: "Diary" });
    renderApp("/settings/vaults");
    expect(await row("Diary")).toHaveTextContent("open now");
    expect(await row("Work")).not.toHaveTextContent("open now");
    expect(screen.queryByRole("button", { name: /^(Re-encrypt|Delete) / })).not.toBeInTheDocument();
  });

  it("a vault this device keeps says how much of it is here", async () => {
    api();
    copy({ all: false, vaults: ["v-work"] });
    renderApp("/settings/vaults");
    await waitFor(async () => expect(cells(await row("Work"))[4]).toBe("0 of 3"));
    expect(cells(await row("Diary"))[4]).toBe("Online only");
  });

  it("a click on a row opens the vault page; Open opens the vault and closes the window", async () => {
    api();
    const router = renderApp(["/", "/settings/vaults"]);
    await userEvent.click(within(await row("Work")).getByText("2 people"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/vaults/Work/overview"));
    expect(await screen.findByRole("heading", { name: "Work", level: 2 })).toBeInTheDocument();

    await act(() => router.navigate("/settings/vaults"));
    await userEvent.click(within(await row("Diary")).getByRole("button", { name: "Open" }));
    expect(useEditor.getState().activeVault).toBe("Diary");
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });
});

describe("the vault page (UX package spec §11.4)", () => {
  it("has a header with the summary and Open vault, and the owner's seven tabs", async () => {
    api();
    const router = renderApp(["/", "/settings/vaults/Work"]);
    const header = await screen.findByRole("heading", { name: "Work", level: 2 });
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/vaults/Work/overview"));
    expect(header.closest("header")).toHaveTextContent("3 notes · 2 MB · shared with 2 people");
    expect((await screen.findByRole("tablist", { name: "Vault" })).textContent).toBe("OverviewSharingAgentsPropertiesSearchOn this deviceDanger");
    // Danger in the danger colour, as This device's.
    expect(screen.getByRole("tab", { name: "Danger" })).toHaveClass("text-danger");
    expect(screen.getByRole("tab", { name: "Overview" })).not.toHaveClass("text-danger");
    await userEvent.click(screen.getByRole("button", { name: "Open vault" }));
    expect(useEditor.getState().activeVault).toBe("Work");
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("sets her icon for the vault from the header's picker, and removes it there", async () => {
    const puts: unknown[] = [];
    let icons: Record<string, string> = {};
    api({
      "GET /api/account/vault-icons": () => json(200, { icons }),
      "PUT /api/account/vault-icons/Work": async (r) => {
        const { icon } = (await r.json()) as { icon: string | null };
        puts.push(icon);
        icons = icon ? { Work: icon } : {};
        return json(200, { icons });
      },
    });
    // After the API's: other requests go to it.
    serveEmojis();
    renderApp("/settings/vaults/Work");
    await screen.findByRole("heading", { name: "Work", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Icon…" }));
    const picker = await screen.findByRole("dialog", { name: "Icon for Work" });
    expect(within(picker).queryByRole("button", { name: "Remove icon" })).toBeNull();
    await userEvent.click(await within(picker).findByRole("gridcell", { name: "Grinning face" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Icon…" })).toHaveTextContent("😀"));
    await userEvent.click(screen.getByRole("button", { name: "Icon…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove icon" }));
    await waitFor(() => expect(puts).toEqual(["😀", null]));
    expect(screen.getByRole("button", { name: "Icon…" })).not.toHaveTextContent("😀");
  });

  it("Overview: Notes, Size and On this device as tiles, and where the rest is", async () => {
    api();
    renderApp("/settings/vaults/Work/overview");
    const tiles = await screen.findByRole("list", { name: "Work at a glance" });
    await waitFor(() => expect(within(tiles).getAllByRole("listitem").map((t) => t.textContent)).toEqual(["Notes3", "Size2 MB", "On this deviceOnline only"]));
    expect(screen.getByRole("link", { name: "Sharing" })).toHaveAttribute("href", "/settings/vaults/Work/sharing");
    expect(screen.getByRole("link", { name: "Danger" })).toHaveAttribute("href", "/settings/vaults/Work/danger");
  });

  it("a vault shared with her: no Sharing, its owner named, and Danger is leaving it", async () => {
    api();
    renderApp("/settings/vaults/Garden/overview");
    const header = (await screen.findByRole("heading", { name: "Garden", level: 2 })).closest("header")!;
    expect(header).toHaveTextContent("5 notes · shared with you by Alice (alice)");
    expect((await screen.findByRole("tablist", { name: "Vault" })).textContent).toBe("OverviewAgentsPropertiesOn this deviceDanger");
    await userEvent.click(screen.getByRole("tab", { name: "Danger" }));
    await userEvent.click(await screen.findByRole("button", { name: "Leave vault…" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Garden");
    expect(screen.queryByRole("button", { name: "Re-encrypt…" })).not.toBeInTheDocument();
  });

  it("an address of a vault she doesn't have leads back to the list", async () => {
    api();
    const router = renderApp(["/", "/settings/vaults/Nope/danger"]);
    await list();
    expect(router.state.location.pathname).toBe("/settings/vaults");
  });

  it("Sharing: the Share list with Create invite link… on top", async () => {
    api({ "GET /api/vaults/Work/access": () => json(200, { ...none, left: [], members: [] }) });
    renderApp("/settings/vaults/Work/sharing");
    const panel = await screen.findByRole("tabpanel");
    expect(await within(panel).findByRole("button", { name: "Create invite link…" })).toBeInTheDocument();
    expect(await within(panel).findByRole("region", { name: "People" })).toHaveTextContent("ada (you)");
  });

  it("Agents: the keys, apps and WebDAV shares with access to this vault, and Give an agent access…", async () => {
    const at = { createdAt: "2026-11-01T09:00:00Z", lastUsedAt: null, revokedAt: null, expiresAt: null };
    api({
      "GET /api/keys": () =>
        json(200, [
          { id: "k1", name: "Laptop", prefix: "kb_1", vaults: { Work: "write" }, kind: "agent", publish: [], ...at },
          { id: "k2", name: "Diary only", prefix: "kb_2", vaults: { Diary: "read" }, kind: "agent", publish: [], ...at },
          { id: "k3", name: "Old", prefix: "kb_3", vaults: { Work: "read" }, kind: "agent", publish: [], ...at, revokedAt: "2026-11-02T09:00:00Z" },
        ]),
      "GET /api/connections": () => json(200, [{ id: "c1", name: "claude.ai", url: "", vaults: { Work: "read" }, actsAs: {}, state: "active", reason: null, client: null, publish: [], ...at }]),
      "GET /api/dav-shares": () => json(200, { enabled: true, shares: [{ id: "s1", username: "dav", label: "Work PC", vaults: { Work: "maintain" }, lostVaults: [], ...at }] }),
    });
    renderApp("/settings/vaults/Work/agents");
    const agents = await screen.findByRole("region", { name: "Agents" });
    await waitFor(() => expect(within(agents).getAllByRole("listitem").map((r) => r.getAttribute("aria-label"))).toEqual(["Laptop", "claude.ai", "Work PC"]));
    expect(within(agents).getByRole("listitem", { name: "Laptop" })).toHaveTextContent("API key · Write");
    expect(within(agents).getByRole("listitem", { name: "claude.ai" })).toHaveTextContent("App · Read");
    expect(within(agents).getByRole("listitem", { name: "Work PC" })).toHaveTextContent("WebDAV share · Maintain");
    expect(within(agents).getByRole("link", { name: "Give an agent access…" })).toHaveAttribute("href", "/settings/access/apps");
  });

  it("Agents: the owner marks her vault Not for AI for everyone who shares it (ADR 0144)", async () => {
    const bodies: unknown[] = [];
    api({
      "PUT /api/vaults/Work/not-for-ai": async (r) => {
        bodies.push(await r.json());
        return json(200, { ...listed[0], notForAi: true });
      },
    });
    renderApp("/settings/vaults/Work/agents");
    const mark = await screen.findByRole("switch", { name: "Not for AI" });
    expect(mark).not.toBeChecked();
    expect(mark).toHaveAccessibleDescription(/Asks agents to leave Work alone/);
    await userEvent.click(mark);
    await waitFor(() => expect(bodies).toEqual([{ notForAi: true }]));
  });

  it("Agents: the owner's mark on a vault shared with her is shown, not hers to clear", async () => {
    api({ "GET /api/vaults": () => json(200, [listed[0], listed[1], { ...listed[2], notForAi: true }]) });
    renderApp("/settings/vaults/Garden/agents");
    const mark = await screen.findByRole("switch", { name: "Not for AI" });
    expect(mark).toBeChecked();
    expect(mark).toBeDisabled();
    expect(mark).toHaveAccessibleDescription("Alice (alice) marked Garden Not for AI, for everyone who shares it.");
  });

  it("Agents: a member marks a vault shared with her Not for AI for herself alone", async () => {
    const bodies: unknown[] = [];
    api({
      "PUT /api/vaults/Garden/not-for-ai": async (r) => {
        bodies.push(await r.json());
        return json(200, { ...listed[2], notForAiMine: true });
      },
    });
    renderApp("/settings/vaults/Garden/agents");
    const mark = await screen.findByRole("switch", { name: "Not for AI, for me" });
    expect(mark).toHaveAccessibleDescription(/Only you see this mark/);
    await userEvent.click(mark);
    await waitFor(() => expect(bodies).toEqual([{ notForAi: true }]));
  });

  it("Properties: the vault's own, without a vault to choose", async () => {
    api();
    renderApp("/settings/vaults/Work/properties");
    expect(await screen.findByText("Reading the properties of Work…")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Vault" })).not.toBeInTheDocument();
  });

  describe("Search", () => {
    const internal = { name: "internal", label: "On this server", description: "", external: false, available: true, reason: null, default: true, needsKey: false, encrypted: true };
    const tensorx = { name: "tensorx", label: "TensorX", description: "EU, zero data retention", external: true, available: true, reason: null, default: false, needsKey: false, encrypted: true };

    it("says which model the vault uses and changes it with the vault's own dialog, its members told", async () => {
      let body: unknown = null;
      api({
        "GET /api/embeddings": () => json(200, [internal, tensorx]),
        "PUT /api/vaults/Work/embeddings": async (r) => {
          body = await r.json();
          return json(200, {});
        },
      });
      renderApp("/settings/vaults/Work/search");
      const panel = await screen.findByRole("tabpanel");
      expect(panel).toHaveTextContent("Built-in");
      await userEvent.click(await within(panel).findByRole("button", { name: "Change…" }));
      const dialog = await screen.findByRole("dialog", { name: "Semantic search in Work" });
      await userEvent.click(within(dialog).getByRole("radio", { name: /TensorX/ }));
      expect(within(dialog).getByRole("note")).toHaveTextContent("Work is shared with 2 people. Their notes, too, go to TensorX from now on.");
      await userEvent.click(within(dialog).getByRole("button", { name: "Send to TensorX" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Semantic search in Work" })).not.toBeInTheDocument());
      expect(body).toEqual({ provider: "tensorx" });
    });

    it("says how far the vault is while it is embedded anew", async () => {
      api({ "GET /api/embeddings": () => json(200, [internal, tensorx]), "GET /api/vaults": () => json(200, [own("Work", "v-work", 3, { embeddings: "tensorx", queued: 1 })]) });
      renderApp("/settings/vaults/Work/search");
      const panel = await screen.findByRole("tabpanel");
      expect(await within(panel).findByRole("status")).toHaveTextContent("Being embedded anew: 1 note left. Until it is, it is found by its words.");
      expect(panel).toHaveTextContent("TensorX");
    });

    it.each([
      [{ indexingHeld: "budget", indexingRenews: "2027-01-01" }, "Indexing is paused: this month's budget for semantic search is used up. Still to embed: 3. Until 1 January, notes not embedded yet are found by their words."],
      [{ indexingHeld: "rate", indexingRenews: null }, "Embedding slowly, as this server limits the tokens per minute. Still to embed: 3. Until then, those notes are found by their words."],
    ])("says why the vault's notes wait", async (held, text) => {
      api({ "GET /api/embeddings": () => json(200, [internal, tensorx]), "GET /api/vaults": () => json(200, [own("Work", "v-work", 3, { embeddings: "tensorx", queued: 3, ...held })]) });
      renderApp("/settings/vaults/Work/search");
      expect(await within(await screen.findByRole("tabpanel")).findByRole("status")).toHaveTextContent(text);
    });

    it("has nothing to change where the server offers only its own model", async () => {
      api({ "GET /api/embeddings": () => json(200, [internal]) });
      renderApp("/settings/vaults/Diary/search");
      const panel = await screen.findByRole("tabpanel");
      await waitFor(() => expect(panel).toHaveTextContent("This server offers only its built-in model."));
      expect(within(panel).queryByRole("button", { name: "Change…" })).not.toBeInTheDocument();
    });

    it("is on the Overview's list for her own vault, and no tab of a vault shared with her", async () => {
      api();
      renderApp("/settings/vaults/Work/overview");
      expect(await screen.findByRole("link", { name: "Search" })).toHaveAttribute("href", "/settings/vaults/Work/search");
      expect(screen.getByRole("link", { name: "Search" }).closest("li")).toHaveTextContent("Search · Which model finds its notes by meaning.");
      cleanup();
      api();
      const router = renderApp("/settings/vaults/Garden/search");
      await waitFor(() => expect(router.state.location.pathname).toBe("/settings/vaults/Garden/overview"));
    });
  });

  it("On this device: without a copy here, it says where to turn one on", async () => {
    api();
    renderApp("/settings/vaults/Work/on-this-device");
    const panel = await screen.findByRole("tabpanel");
    expect(await within(panel).findByText(/Keep my notes on this device is off here/)).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: "This device" })).toHaveAttribute("href", "/settings/this-device/offline");
    expect(panel).toHaveTextContent("Turn it on in This device, then keep Work here.");
  });

  it("has no list of access events below: that is Me › Access history now", async () => {
    api();
    renderApp("/settings/vaults");
    await row("Work");
    expect(screen.queryByRole("region", { name: "Shared vaults" })).not.toBeInTheDocument();
  });

  it("On this device: with Keep new vaults on, turning one vault off leaves it out by name and leaves the rest", async () => {
    api();
    const mirror = copy({ all: true });
    renderApp("/settings/vaults/Work/on-this-device");
    const toggle = await screen.findByRole("switch", { name: "Keep Work on this device" });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    await waitFor(() => expect(mirror.choice).toMatchObject({ all: true, except: ["v-work"] }));
  });

  it("On this device: the switch keeps the vault on this device, the one place it is chosen", async () => {
    api();
    const mirror = copy({ all: false, vaults: ["v-diary"] });
    renderApp("/settings/vaults/Work/on-this-device");
    const toggle = await screen.findByRole("switch", { name: "Keep Work on this device" });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText("Opens only while you're online")).toBeInTheDocument();
    await userEvent.click(toggle);
    await waitFor(() => expect(mirror.choice.vaults).toEqual(["v-diary", "v-work"]));
    expect(await screen.findByText("0 of 3 notes are here so far")).toBeInTheDocument();
  });

  describe("Danger", () => {
    const open = async () => {
      renderApp("/settings/vaults/Diary/danger");
      return screen.findByRole("tabpanel");
    };

    it("two rows: Re-encrypt and Delete, each with what it does", async () => {
      api();
      const panel = await open();
      const rekey = await within(panel).findByRole("group", { name: "Re-encrypt Diary" });
      expect(rekey).toHaveTextContent("API keys, connected apps and WebDAV shares with access to it lose it and need to be set up or reconnected.");
      const del = within(panel).getByRole("group", { name: "Delete Diary" });
      expect(del).toHaveTextContent("API keys and WebDAV shares keep their other vaults; one that had only this one is revoked.");
      expect(within(del).getByRole("button", { name: "Delete vault…" })).toBeInTheDocument();
    });

    it("re-encrypting lists the keys and apps that lose access first", async () => {
      const bodies: unknown[] = [];
      let release: () => void = () => {};
      const access = new Promise<void>((resolve) => (release = resolve));
      api({
        "GET /api/vaults/Diary/access": async () => (await access, json(200, { apiKeys: ["laptop", "phone"], connections: ["claude"], shares: ["Work PC"], members: [] })),
        "POST /api/vaults/Diary/rekey": async (r) => (bodies.push(await r.json()), json(200, { revokedApiKeys: 2, disconnectedApps: 1, revokedShares: 1 })),
      });
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const invalidated = vi.spyOn(queryClient, "invalidateQueries");
      renderApp("/settings/vaults/Diary/danger", queryClient);
      const panel = await screen.findByRole("tabpanel");
      await userEvent.click(await within(panel).findByRole("button", { name: "Re-encrypt…" }));

      const dialog = screen.getByRole("alertdialog", { name: "Re-encrypt Diary?" });
      expect(within(dialog).queryByLabelText("Your password")).not.toBeInTheDocument();
      release();
      const keys = await within(dialog).findByRole("list", { name: "API keys" });
      expect(within(keys).getAllByRole("listitem").map((i) => i.textContent)).toEqual(["laptop", "phone"]);
      expect(within(within(dialog).getByRole("list", { name: "Connected apps" })).getAllByRole("listitem").map((i) => i.textContent)).toEqual(["claude"]);
      expect(within(within(dialog).getByRole("list", { name: "WebDAV shares" })).getAllByRole("listitem").map((i) => i.textContent)).toEqual(["Work PC"]);

      await userEvent.type(within(dialog).getByLabelText("Your password"), "my password, long");
      await userEvent.click(within(dialog).getByRole("button", { name: "Re-encrypt vault" }));

      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(bodies).toEqual([{ password: "my password, long" }]);
      expect(within(panel).getByRole("status")).toHaveTextContent("Diary is re-encrypted. 2 API keys were revoked and 1 app was disconnected. 1 WebDAV share was revoked.");
      expect(invalidated).toHaveBeenCalledWith({ queryKey: ["dav-shares"] });
      expect(contact).toHaveBeenCalled();
      expect(JSON.stringify(queryClient.getMutationCache().getAll().map((m) => m.state.variables))).not.toContain("my password");
    });

    it("names the members' keys and apps that lose the vault too", async () => {
      const member = (label: string, credentials: { name: string; kind: string }[]) => ({
        id: label, label, role: "write", status: "active", confirm: false, acceptedAt: null, redeemedAt: null, expiresAt: null,
        credentials: credentials.map((c) => ({ ...c, lastUsedAt: null })),
      });
      api({
        "GET /api/vaults/Diary/access": () =>
          json(200, { apiKeys: [], connections: [], shares: [], members: [member("Bob", []), member("Carol", [{ name: "Carols Agent", kind: "key" }, { name: "claude", kind: "connection" }])] }),
      });
      const panel = await open();
      await userEvent.click(await within(panel).findByRole("button", { name: "Re-encrypt…" }));
      const dialog = screen.getByRole("alertdialog", { name: "Re-encrypt Diary?" });
      const members = await within(dialog).findByRole("list", { name: "Members' keys and apps" });
      expect(within(members).getAllByRole("listitem").map((i) => i.textContent)).toEqual(["Carol: Carols Agent, claude"]);
    });

    it("shows the server's sentence when the vault is busy", async () => {
      contact.mockClear();
      api({
        "GET /api/vaults/Diary/access": () => json(200, none),
        "POST /api/vaults/Diary/rekey": () => json(503, { error: "This vault is being re-encrypted; try again in a moment." }),
      });
      const panel = await open();
      await userEvent.click(await within(panel).findByRole("button", { name: "Re-encrypt…" }));
      const dialog = screen.getByRole("alertdialog", { name: "Re-encrypt Diary?" });
      expect(await within(dialog).findByText("No API key, connected app or WebDAV share has access to it.")).toBeInTheDocument();
      await userEvent.type(within(dialog).getByLabelText("Your password"), "my password, long");
      await userEvent.click(within(dialog).getByRole("button", { name: "Re-encrypt vault" }));
      expect(await within(dialog).findByText("This vault is being re-encrypted; try again in a moment.")).toBeInTheDocument();
      expect(contact).not.toHaveBeenCalled();
    });

    it("the page and its dialogs go when the vault is hidden again", async () => {
      api({ "GET /api/vaults/Diary/access": () => json(200, none) });
      const router = renderApp(["/", "/settings/vaults/Diary/danger"]);
      const panel = await screen.findByRole("tabpanel");
      await userEvent.click(await within(panel).findByRole("button", { name: "Re-encrypt…" }));
      expect(screen.getByRole("alertdialog", { name: "Re-encrypt Diary?" })).toBeInTheDocument();
      act(() => useDiscreet.setState({ gone: new Set(["Diary"]), names: new Set() }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      await waitFor(() => expect(router.state.location.pathname).toBe("/settings/vaults"));
    });

    it("mounts the deletion dialog inside the tap, Cancel focused (spec §5)", async () => {
      api();
      const panel = await open();
      fireEvent.click(await within(panel).findByRole("button", { name: "Delete vault…" }));
      const dialog = screen.getByRole("alertdialog", { name: "Delete Diary forever?" });
      expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    });

    it("deletes a vault with the password and its name typed, then goes back to the list", async () => {
      const bodies: unknown[] = [];
      let vaults = listed;
      api({
        "GET /api/vaults": () => json(200, vaults),
        "POST /api/vaults/Diary/delete": async (r) => {
          bodies.push(await r.json());
          vaults = vaults.filter((v) => v.name !== "Diary");
          return noContent();
        },
      });
      useEditor.getState().openNote("/Diary/today.md");
      const router = renderApp(["/", "/settings/vaults/Diary/danger"]);
      const panel = await screen.findByRole("tabpanel");
      await userEvent.click(await within(panel).findByRole("button", { name: "Delete vault…" }));
      const dialog = screen.getByRole("alertdialog", { name: "Delete Diary forever?" });
      await userEvent.type(within(dialog).getByLabelText("Type Diary to confirm"), "Diary");
      await userEvent.type(within(dialog).getByLabelText("Your password"), "my password, long");
      await userEvent.click(within(dialog).getByRole("button", { name: "Delete Diary" }));

      await waitFor(() => expect(router.state.location.pathname).toBe("/settings/vaults"));
      expect(bodies).toEqual([{ password: "my password, long", confirm: "Diary" }]);
      expect(useEditor.getState().currentPath).toBeNull();
      await waitFor(async () => expect(within(await list()).queryByRole("row", { name: "Diary" })).not.toBeInTheDocument());
    });
  });
});
