// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, renderApp, user } from "../../test/app";

function api(byok: boolean | object = false, who: { role: string } = user, curl = false) {
  return fakeApi({
    "GET /api/account/fetch-sites": () => json(200, { sites: [], unopenable: false, anyHostOffered: false, anyHost: false }),
    "GET /api/admin/users": () => json(200, []),
    "GET /api/admin/deletions": () => json(200, { configured: true, restored: [] }),
    "GET /api/admin/invitations": () => json(200, []),
    "GET /api/admin/server": () => json(200, { deletionsListed: true, defaultQuota: null, privacyContact: null, keySlotsP256: 0, keySlotsHybrid: 0 }),
    "GET /api/account/embeddings-key": () => json(200, typeof byok === "boolean" ? { offered: byok, keySaved: false, last4: null, refusedAt: null } : byok),
    "GET /api/session": () => json(200, { user: who, previousSignInAt: null, curlEnabled: curl }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "POST /api/ws-ticket": () => json(503, { error: "later" }),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/account/credentials": () => json(200, { passwordChangedAt: null, recoveryKeyMadeAt: null }),
    "GET /api/sessions": () => json(200, []),
    "GET /api/account/two-factor": () => json(200, { enabled: false, recoveryCodesLeft: 0, enabledAt: null }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
    "GET /api/keys": () => json(200, []),
    "GET /api/connections": () => json(200, []),
    "GET /api/dav-shares": () => json(200, { enabled: true, shares: [] }),
    "GET /api/skills": () => json(200, { skills: [], withoutSkills: [] }),
    "GET /api/skills/marketplaces": () => json(200, { enabled: false, marketplaces: [] }),
    "POST /api/skills/updates/check": () => json(200, []),
  });
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const settings = () => screen.findByRole("dialog", { name: "Settings" });

describe("the settings window", () => {
  it("lists the entries in order, under their group headings", async () => {
    api();
    renderApp("/settings/general/appearance");
    const nav = within(await settings()).getByRole("navigation", { name: "Settings" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual(["General", "Vaults", "This device", "Account", "Access", "Skills", "About"]);
    // A heading goes with the first entry of each group shown: the group of Services and Data sources has none here.
    expect(Array.from(nav.querySelectorAll("p")).map((p) => p.textContent)).toEqual(["Personal", "Agents", "Server"]);
    expect(within(nav).getByRole("link", { name: "General" })).toHaveAttribute("href", "/settings/general/appearance");
    expect(within(nav).getByRole("link", { name: "This device" })).toHaveAttribute("href", "/settings/this-device/overview");
    expect(within(nav).getByRole("link", { name: "Access" })).toHaveAttribute("href", "/settings/access/keys");
    expect(within(nav).getByRole("link", { name: "Account" })).toHaveAttribute("href", "/settings/account/sign-in");
    expect(within(nav).getByRole("link", { name: "Skills" })).toHaveAttribute("href", "/settings/skills/installed");
    expect(within(nav).getByRole("link", { name: "About" })).toHaveAttribute("href", "/settings/about/kumbu");
    expect(within(nav).getByRole("link", { name: "General" })).toHaveAttribute("aria-current", "page");
  });

  it("General holds Appearance, Calendar and Editor as tabs", async () => {
    api();
    renderApp("/settings/general");
    const window = await settings();
    const tabs = await within(window).findByRole("tablist", { name: "General" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Appearance", "Calendar", "Editor"]);
    expect(within(tabs).getByRole("tab", { name: "Appearance" })).toHaveAttribute("aria-selected", "true");
  });

  it("adds Services, with Semantic search on it, where the server offers a key of one's own", async () => {
    api(true);
    renderApp("/settings/services");
    const window = await settings();
    const nav = within(window).getByRole("navigation", { name: "Settings" });
    expect(await within(nav).findByRole("link", { name: "Services" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual(["General", "Vaults", "This device", "Account", "Access", "Skills", "Services", "About"]);
    expect(Array.from(nav.querySelectorAll("p")).map((p) => p.textContent)).toEqual(["Personal", "Agents", "Outside Kumbu²", "Server"]);
    const tabs = await within(window).findByRole("tablist", { name: "Services" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Semantic search"]);
    expect(await within(window).findByRole("region", { name: "Semantic search" })).toBeInTheDocument();
  });

  it("adds Services where only the server's key provides semantic search", async () => {
    api({ offered: false, keySaved: false, last4: null, refusedAt: null, page: { server: ["TensorX"], own: false, used: 0 } });
    renderApp("/settings/general/appearance");
    const nav = within(await settings()).getByRole("navigation", { name: "Settings" });
    expect(await within(nav).findByRole("link", { name: "Services" })).toHaveAttribute("href", "/settings/services");
  });

  it("keeps Services for a saved key the page no longer offers", async () => {
    api({ offered: false, keySaved: true, last4: "abcd", refusedAt: null, page: { server: [], own: false, used: 0 } });
    renderApp("/settings/general/appearance");
    const nav = within(await settings()).getByRole("navigation", { name: "Settings" });
    expect(await within(nav).findByRole("link", { name: "Services" })).toBeInTheDocument();
  });

  it("shows the semantic search tab where only the server provides it", async () => {
    api({ offered: false, keySaved: false, last4: null, refusedAt: null, page: { server: ["TensorX"], own: false, used: 0 } }, user, true);
    renderApp("/settings/services/semantic-search");
    const window = await settings();
    const tabs = await within(window).findByRole("tablist", { name: "Services" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Semantic search"]);
    expect(await within(window).findByRole("region", { name: "Semantic search" })).toHaveTextContent("Provided by your server (TensorX)");
  });

  it("adds Data sources, with Web fetching on it, where the server fetches from the web", async () => {
    api(false, user, true);
    renderApp("/settings/data-sources");
    const window = await settings();
    const nav = within(window).getByRole("navigation", { name: "Settings" });
    expect(await within(nav).findByRole("link", { name: "Data sources" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual(["General", "Vaults", "This device", "Account", "Access", "Skills", "Data sources", "About"]);
    const tabs = await within(window).findByRole("tablist", { name: "Data sources" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Web fetching"]);
    expect(await within(window).findByRole("region", { name: "Fetching from the web" })).toBeInTheDocument();
  });

  it("gives Services and Data sources each their own tabs, the selected one neutral", async () => {
    api(true, user, true);
    renderApp("/settings/data-sources/web-fetching");
    const window = await settings();
    const nav = within(window).getByRole("navigation", { name: "Settings" });
    await within(nav).findByRole("link", { name: "Services" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual(["General", "Vaults", "This device", "Account", "Access", "Skills", "Services", "Data sources", "About"]);
    const tabs = await within(window).findByRole("tablist", { name: "Data sources" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Web fetching"]);
    const selected = within(tabs).getByRole("tab", { name: "Web fetching" });
    expect(selected).toHaveAttribute("aria-selected", "true");
    expect(selected).toHaveClass("bg-raised");
    expect(selected).not.toHaveClass("bg-accent");
    expect(await within(window).findByRole("region", { name: "Fetching from the web" })).toBeInTheDocument();
    expect(within(window).queryByRole("region", { name: "Semantic search" })).not.toBeInTheDocument();
  });

  it("General's Editor tab holds the changes made elsewhere, This device the offline copy", async () => {
    api();
    renderApp("/settings/general/editor");
    let window = await settings();
    expect(await within(window).findByRole("region", { name: "Changes made elsewhere" })).toBeInTheDocument();
    expect(within(within(window).getByRole("navigation", { name: "Settings" })).getByRole("link", { name: "General" })).toHaveAttribute("aria-current", "page");
    cleanup();

    api();
    renderApp("/settings/this-device/offline");
    window = await settings();
    expect(await within(window).findByRole("region", { name: "Offline" })).toBeInTheDocument();
    expect(within(within(window).getByRole("navigation", { name: "Settings" })).getByRole("link", { name: "This device" })).toHaveAttribute("aria-current", "page");
  });

  it.each([
    ["sign-in", ["Password", "Two-factor sign-in", "Passkeys"]],
    ["keys", ["Recovery key", "Re-encrypt all my vaults"]],
    ["privacy", ["Discreet vaults", "Ask for my password before downloading several files"]],
    ["data", ["Export my vaults", "Import vaults", "Delete account"]],
  ])("Account's %s tab shows its rows only", async (tab, names) => {
    api();
    renderApp(`/settings/account/${tab}`);
    const window = await settings();
    const tabs = await within(window).findByRole("tablist", { name: "Account" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Sign-in", "Keys", "Privacy", "Data"]);
    for (const name of names) expect(await within(window).findByRole("group", { name })).toBeInTheDocument();
    const shown = within(window)
      .getAllByRole("group")
      .map((r) => document.getElementById(r.getAttribute("aria-labelledby")!)?.textContent);
    expect(shown).toEqual(names);
    // The sessions are a list of their own, under the rows.
    expect(within(window).queryAllByRole("region", { name: "Sessions" })).toHaveLength(tab === "sign-in" ? 1 : 0);
    expect(within(within(window).getByRole("navigation", { name: "Settings" })).getByRole("link", { name: "Account" })).toHaveAttribute("aria-current", "page");
  });

  it.each([
    ["Access", "/settings/access/keys", "Apps", "/settings/access/apps"],
    ["Skills", "/settings/skills/installed", "Try", "/settings/skills/try"],
    ["Account", "/settings/account/sign-in", "Privacy", "/settings/account/privacy"],
    ["General", "/settings/general/appearance", "Calendar", "/settings/general/calendar"],
  ])("%s tabs replace inside the window", async (list, from, name, to) => {
    api();
    const router = renderApp(["/", from]);
    const window = await settings();
    await userEvent.click(within(await within(window).findByRole("tablist", { name: list })).getByRole("tab", { name: new RegExp(`^${name}\\b`) }));
    await waitFor(() => expect(router.state.location.pathname).toBe(to));
    expect(router.state.historyAction).toBe("REPLACE");

    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument());
  });

  it.each(["admin", "primary_admin"])("gives a %s the Admin entry, under Server before About, in the warning colour", async (role) => {
    api(false, { ...user, role });
    renderApp("/settings/general/appearance");
    const nav = within(await settings()).getByRole("navigation", { name: "Settings" });
    const admin = await within(nav).findByRole("link", { name: "Admin" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual(["General", "Vaults", "This device", "Account", "Access", "Skills", "Admin", "About"]);
    expect(admin).toHaveAttribute("href", "/settings/admin/users");
    expect(admin).toHaveClass("text-warning");
    expect(within(nav).getByRole("link", { name: "About" })).not.toHaveClass("text-warning");
  });

  it("renders no Admin entry for anyone else", async () => {
    api();
    renderApp("/settings/general/appearance");
    const nav = within(await settings()).getByRole("navigation", { name: "Settings" });
    await within(nav).findByRole("link", { name: "About" });
    expect(within(nav).queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("Admin has Users, Invitations, External providers and Server as neutral tabs that replace inside the window", async () => {
    api(false, { ...user, role: "admin" });
    const router = renderApp(["/", "/settings/admin/users"]);
    const window = await settings();
    expect(within(within(window).getByRole("navigation", { name: "Settings" })).getByRole("link", { name: "Admin" })).toHaveAttribute("aria-current", "page");
    const tabs = await within(window).findByRole("tablist", { name: "Admin" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Users", "Invitations", "External providers", "Server"]);
    // Coral stays the navigation's identity only (UX package spec §11.10): the selected tab is raised and neutral.
    const selected = within(tabs).getByRole("tab", { name: "Users" });
    expect(selected).toHaveAttribute("aria-selected", "true");
    expect(selected).toHaveClass("bg-raised");
    expect(selected).not.toHaveClass("bg-warning");
    expect(within(tabs).getByRole("tab", { name: "Server" })).not.toHaveClass("text-warning");
    await userEvent.click(within(tabs).getByRole("tab", { name: "Invitations" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/admin/invitations"));
    expect(router.state.historyAction).toBe("REPLACE");
    expect(await within(window).findByRole("button", { name: "New invitation…" })).toBeInTheDocument();
  });

  it("tells a non-admin at Admin's address that only an admin can see it", async () => {
    api();
    renderApp("/settings/admin/invitations");
    const window = await settings();
    expect(await within(window).findByText("Only an admin can see this.")).toBeInTheDocument();
    expect(within(window).queryByRole("button", { name: "New invitation…" })).not.toBeInTheDocument();
  });

  it.each([
    ["/admin/users", "/settings/admin/users"],
    ["/admin/invitations", "/settings/admin/invitations"],
    ["/admin", "/settings/admin/users"],
    ["/settings/admin", "/settings/admin/users"],
    ["/admin/server", "/settings/admin/server"],
    ["/settings/admin/nothing", "/settings/admin/users"],
  ])("takes %s to %s", async (from, to) => {
    api(false, { ...user, role: "admin" });
    const router = renderApp(from);
    await settings();
    await waitFor(() => expect(router.state.location.pathname).toBe(to));
  });
});
