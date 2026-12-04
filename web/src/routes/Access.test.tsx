// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

function api(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/keys": () => json(200, []),
    "GET /api/connections": () => json(200, []),
    "GET /api/dav-shares": () => json(200, { enabled: true, shares: [] }),
    ...overrides,
  });
}

// A tab's name is its label and, once its list is in, its count.
const tab = (name: string) => within(screen.getByRole("tablist", { name: "Access" })).getByRole("tab", { name: new RegExp(`^${name}( \\d+)?$`) });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
});

describe("Access", () => {
  it("shows the three tabs and the keys tab by default", async () => {
    api();
    const router = renderApp("/access");

    expect(within(await screen.findByRole("dialog", { name: "Settings" })).getByRole("tablist", { name: "Access" })).toBeInTheDocument();
    expect(screen.getByText("Everything that opens your vaults without you signing in: agents, apps and drives.")).toBeInTheDocument();
    const tabs = () => within(screen.getByRole("tablist", { name: "Access" })).getAllByRole("tab");
    await waitFor(() => expect(tabs().map((t) => t.textContent)).toEqual(["API keys 0", "Apps 0", "WebDAV 0"]));
    expect(tab("API keys")).toHaveAttribute("aria-selected", "true");
    expect(tab("Apps")).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel", { name: /^API keys/ })).toContainElement(screen.getByRole("button", { name: "New key" }));
    expect(screen.queryByText("For apps that sign in through OAuth: claude.ai, ChatGPT.")).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/access/keys");
  });

  it("counts what still opens something on each tab, in the neutral selected state", async () => {
    const live = { id: "k1", name: "Laptop", prefix: "Ab12", vaults: { Work: "write" }, createdAt: "2026-10-01T09:00:00Z", lastUsedAt: null, revokedAt: null, expiresAt: null, kind: "agent", publish: [], mayFetch: false };
    const share = { id: "s1", username: "ada.s1", label: "PC", vaults: { Work: "read" }, createdAt: "2026-10-01T09:00:00Z", lastUsedAt: null, revokedAt: null, expiresAt: null, lostVaults: [] };
    api({
      "GET /api/keys": () => json(200, [live, { ...live, id: "k2", revokedAt: "2026-10-02T09:00:00Z" }, { ...live, id: "k3", expiresAt: "2026-01-01T09:00:00Z" }]),
      "GET /api/connections": () => json(200, [connection, { ...connection, id: "c2", state: "revoked" }, { ...connection, id: "c3", state: "needs_reconnect" }]),
      "GET /api/dav-shares": () => json(200, { enabled: true, shares: [{ ...share, revokedAt: "2026-10-02T09:00:00Z" }] }),
    });
    renderApp("/settings/access/keys");

    await waitFor(() => expect(tab("API keys")).toHaveAccessibleName("API keys 1"));
    expect(tab("Apps")).toHaveAccessibleName("Apps 2");
    expect(tab("WebDAV")).toHaveAccessibleName("WebDAV 0");
    expect(tab("API keys")).toHaveClass("bg-raised", "text-text");
    expect(tab("API keys")).not.toHaveClass("bg-accent");
    expect(tab("Apps")).not.toHaveClass("bg-raised");
  });

  it.each([
    ["keys", "For agents that run on a machine: Claude Code, scripts.", "New key"],
    ["apps", "For apps that sign in through OAuth: claude.ai, ChatGPT.", "Connect an app"],
    ["dav", "For file managers and sync tools: Dolphin, Finder, rclone.", "New share"],
  ])("the %s tab has its hint and its button, at normal width, in one row", async (id, hint, button) => {
    api();
    renderApp(`/settings/access/${id}`);

    const new_ = await screen.findByRole("button", { name: button });
    expect(new_).toHaveClass("bg-accent");
    expect(new_).not.toHaveClass("w-full");
    expect(new_.parentElement).toContainElement(screen.getByText(hint));
  });

  it("the tab is in the URL", async () => {
    api();
    const router = renderApp("/settings/access/apps");

    expect(await screen.findByRole("button", { name: "Connect an app" })).toBeInTheDocument();
    expect(tab("Apps")).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("button", { name: "New key" })).not.toBeInTheDocument();
    expect(tab("API keys")).toHaveAttribute("href", "/settings/access/keys");
    expect(tab("WebDAV")).toHaveAttribute("href", "/settings/access/dav");

    await userEvent.click(tab("WebDAV"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/access/dav"));
    expect(tab("WebDAV")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: /^WebDAV/ })).toBeInTheDocument();

    await userEvent.keyboard("{ArrowLeft}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/access/apps"));
    expect(tab("Apps")).toHaveFocus();

    await userEvent.click(tab("API keys"));
    expect(await screen.findByRole("button", { name: "New key" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/access/keys");
  });

  it("/keys redirects to /settings/access/keys", async () => {
    api();
    const router = renderApp("/keys");

    expect(await screen.findByRole("button", { name: "New key" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/access/keys");
    expect(tab("API keys")).toHaveAttribute("aria-selected", "true");
  });

  it("a new connection's address has the page to itself, without the tabs, until done", async () => {
    api({ "POST /api/connections": () => json(201, connection) });
    renderApp("/settings/access/apps");
    await connect();

    expect(await screen.findByText(connection.url)).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByText("For apps that sign in through OAuth: claude.ai, ChatGPT.")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Everything that opens your vaults/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByRole("tablist", { name: "Access" })).toBeInTheDocument();
    expect(tab("Apps")).toHaveAttribute("aria-selected", "true");
  });

  it("leaving in the middle of a reveal and coming back shows the tabs again", async () => {
    api({ "POST /api/connections": () => json(201, connection) });
    const router = renderApp(["/settings/access/keys", "/settings/access/apps"]);
    await connect();
    expect(await screen.findByText(connection.url)).toBeInTheDocument();

    await act(() => router.navigate(-1));
    expect(await screen.findByRole("button", { name: "New key" })).toBeInTheDocument();
    await act(() => router.navigate("/settings/access/apps"));
    expect(await screen.findByRole("button", { name: "Connect an app" })).toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "Access" })).toBeInTheDocument();
    expect(tab("Apps")).toHaveAttribute("aria-selected", "true");
  });

  it("an unknown tab leads to the keys tab", async () => {
    api();
    const router = renderApp("/settings/access/foo");

    expect(await screen.findByRole("button", { name: "New key" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/access/keys");
  });

  it("Home and End move to the first and the last tab, in place of the current entry", async () => {
    api();
    const router = renderApp(["/", "/settings/access/apps"]);
    await screen.findByRole("button", { name: "Connect an app" });
    tab("Apps").focus();

    await userEvent.keyboard("{End}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/access/dav"));
    expect(tab("WebDAV")).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/access/keys"));
    expect(tab("API keys")).toHaveFocus();

    await act(() => router.navigate(-1));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });
});

const connection = {
  id: "c1",
  name: "Work",
  url: "https://kumbu.example.org/mcp/c/Zk3-connection-token",
  vaults: { Work: "write" },
  actsAs: {},
  createdAt: "2026-10-01T09:00:00Z",
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
  state: "waiting",
  reason: null,
  client: null,
  publish: [],
};

async function connect() {
  await userEvent.click(await screen.findByRole("button", { name: "Connect an app" }));
  const dialog = screen.getByRole("dialog", { name: "Connect an app" });
  await userEvent.type(within(dialog).getByLabelText("Name"), "Work");
  await userEvent.click(within(within(dialog).getByRole("group", { name: "Work" })).getByLabelText("Read and write"));
  await userEvent.click(within(dialog).getByRole("button", { name: "Connect an app" }));
}
