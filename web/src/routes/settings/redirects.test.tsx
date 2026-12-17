// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, renderApp, user } from "../../test/app";

function api(curl = false) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, curlEnabled: curl }),
    "GET /api/account/embeddings-key": () => json(200, { offered: true, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/account/wikipedia": () => json(200, { offered: true, languages: ["en"] }),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "Europe/Vienna" }),
    "GET /api/legal": () => json(200, { imprint: "<p>Imprint</p>", privacy: "<p>Privacy</p>" }),
    "GET /api/account/fetch-sites": () => json(200, { sites: [], unopenable: false, anyHostOffered: false, anyHost: false }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "POST /api/ws-ticket": () => json(503, { error: "later" }),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
  sessionStorage.clear();
});

describe("the old addresses", () => {
  it.each([
    ["/settings", "/settings/general/appearance"],
    ["/settings#install", "/settings/about/kumbu#install"],
    ["/settings#discreet-vaults", "/settings/account/privacy#discreet-vaults"],
    ["/settings/offline", "/settings/this-device/overview"],
    ["/settings/security", "/settings/account/sign-in"],
    ["/settings/security#discreet-vaults", "/settings/account/privacy#discreet-vaults"],
    ["/settings/data", "/settings/account/data"],
    ["/settings/account", "/settings/account/sign-in"],
    ["/settings/external", "/settings/services/semantic-search"],
    ["/settings/external/semantic-search", "/settings/services/semantic-search"],
    ["/settings/appearance", "/settings/general/appearance"],
    ["/settings/editor", "/settings/general/editor"],
    ["/settings/calendar", "/settings/general/calendar"],
    ["/settings/wikipedia", "/settings/data-sources/wikipedia"],
    ["/settings/legal", "/settings/about/legal"],
    ["/settings/about", "/settings/about/kumbu"],
    ["/access", "/settings/access/keys"],
    ["/keys", "/settings/access/keys"],
    ["/access/apps", "/settings/access/apps"],
    ["/skills", "/settings/skills/installed"],
    ["/skills/try", "/settings/skills/try"],
  ])("%s goes to %s, in its place", async (from, to) => {
    api();
    const router = renderApp(["/", from]);
    await waitFor(() => expect(router.state.location.pathname + router.state.location.hash).toBe(to));
    expect(router.state.historyAction).toBe("REPLACE");
    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeInTheDocument();
  });

  it.each(["/settings/fetching", "/settings/external/web-fetching"])("%s goes to Data sources' Web fetching tab, its query along", async (from) => {
    api(true);
    const router = renderApp(["/", `${from}?add=data.example&path=%2Fv2%2F`]);
    await waitFor(() =>
      expect(router.state.location.pathname + router.state.location.search).toBe("/settings/data-sources/web-fetching?add=data.example&path=%2Fv2%2F"),
    );
    expect(router.state.historyAction).toBe("REPLACE");
    expect(await screen.findByRole("tablist", { name: "Data sources" })).toBeInTheDocument();
  });

  it("/skills/add still adds a shared skill, before the app", async () => {
    fakeApi({ "GET /api/session": () => json(401, { error: "Sign in first." }) });
    const router = renderApp("/skills/add#ABCD-EFGH-JKLM-NPQR-STUV-WXYZ");
    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin?next=%2Fskills%2Fadd");
    expect(router.state.location.pathname).toBe("/skills/add");
    expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
  });
});
