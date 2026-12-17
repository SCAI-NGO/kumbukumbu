// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const legal = { imprint: "# Imprint\n\nAlex Example, Vienna", privacy: "# Privacy statement\n\nWe keep your notes encrypted.", ownPrivacy: false };

function signedIn(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "Europe/Vienna" }),
    "GET /api/legal": () => json(200, legal),
    ...overrides,
  });
}

beforeEach(() => localStorage.clear());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("Imprint and privacy", () => {
  it("links both from the sign-in page, in a tab of their own", async () => {
    const fetch = fakeApi({ "GET /api/legal": () => json(200, legal) });
    renderApp("/signin");

    const nav = await screen.findByRole("navigation", { name: "Legal" });
    expect(within(nav).getByRole("link", { name: "Imprint" })).toHaveAttribute("href", "/legal#imprint");
    expect(within(nav).getByRole("link", { name: "Privacy" })).toHaveAttribute("target", "_blank");
    // Asked in the language shown.
    expect(new URL(fetch.mock.calls[0][0].url).searchParams.get("lang")).toBe("en");
  });

  it("links nothing while the server shows neither", async () => {
    const fetch = fakeApi({ "GET /api/legal": () => json(404, { error: "This server shows no imprint or privacy statement." }) });
    renderApp("/signin");

    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await screen.findByRole("button", { name: "Sign in" });
    expect(screen.queryByRole("navigation", { name: "Legal" })).toBeNull();
    // True of every instance, so said on every one.
    expect(screen.getByText("No cookie banner: Kumbu² keeps only what it needs to work, with no analytics and no tracking.")).toBeInTheDocument();
  });

  it("links only the privacy statement without an imprint", async () => {
    fakeApi({ "GET /api/legal": () => json(200, { ...legal, imprint: null }) });
    renderApp("/signin");

    const nav = await screen.findByRole("navigation", { name: "Legal" });
    expect(within(nav).queryByRole("link", { name: "Imprint" })).toBeNull();
    expect(within(nav).getByRole("link", { name: "Privacy" })).toBeInTheDocument();
  });

  it("shows both on their page without signing in", async () => {
    fakeApi({ "GET /api/legal": () => json(200, legal) });
    renderApp("/legal#privacy");

    expect(await screen.findByRole("heading", { name: "Imprint" })).toBeInTheDocument();
    expect(screen.getByText("Alex Example, Vienna")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Privacy statement" })).toBeInTheDocument();
  });

  it("is a tab of Settings once signed in", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
    signedIn();
    renderApp("/settings/about/legal");

    expect(await screen.findByRole("heading", { name: "Privacy statement" })).toBeInTheDocument();
    const window = within(await screen.findByRole("dialog", { name: "Settings" }));
    expect(window.getByRole("navigation", { name: "Settings" }).querySelector('[aria-current="page"]')).toHaveTextContent("About");
    expect(await within(window.getByRole("tablist", { name: "About" })).findByRole("tab", { name: "Imprint & privacy" })).toHaveAttribute("href", "/settings/about/legal");
  });

  it("is no tab of Settings while the server shows none", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
    signedIn({ "GET /api/legal": () => json(404, { error: "This server shows no imprint or privacy statement." }) });
    renderApp("/settings/about");

    const window = within(await screen.findByRole("dialog", { name: "Settings" }));
    const tabs = await window.findByRole("tablist", { name: "About" });
    await waitFor(() => expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["About"]));
  });
});
