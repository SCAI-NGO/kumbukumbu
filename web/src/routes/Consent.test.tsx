// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userKey, type SealedMirror } from "eidolon-core/store/mirror";
import { useOfflineCopy } from "../offline/copy";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";
import { safeNext } from "./SignIn";

const view = {
  requestId: "r1",
  client: { name: "Claude · claude.ai", host: "claude.ai", verified: true },
  redirectHost: "claude.ai",
  connection: { name: "Work", vaults: { Arbeit: "write", Privat: "read" }, actsAs: {} as Record<string, string>, expiresAt: null as string | null, currentClient: null, publish: [] as string[] },
  renewal: false,
  problem: null as string | null,
};
const redirect = "https://claude.ai/api/mcp/auth_callback?code=kumbu_ac_secret&state=s";
const expired = "This request has expired; start the connection again in the app.";
const otherAccount = "This request is for another Kumbu² account; sign in as the connection's owner.";

const path = (router: ReturnType<typeof renderApp>) => router.state.location.pathname + router.state.location.search;

const assign = vi.fn();

function api(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/oauth/requests/r1": () => json(200, view),
    "POST /api/oauth/requests/r1/decision": () => json(200, { redirect }),
    ...overrides,
  });
}

const decisions = (fetch: ReturnType<typeof api>) => fetch.mock.calls.map(([r]) => r as Request).filter((r) => r.url.endsWith("/decision"));

beforeEach(() => {
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign });
});

afterEach(() => {
  cleanup();
  useOfflineCopy.getState().clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
});

describe("Consent", () => {
  it("says the notes are opening while the request is read", async () => {
    vi.spyOn(performance, "now").mockReturnValue(500);
    const fetch = api({ "GET /api/oauth/requests/r1": () => new Promise<Response>(() => {}) });
    renderApp("/consent?request=r1");
    await waitFor(() => expect(fetch.mock.calls.some(([r]) => (r as Request).url.endsWith("/api/oauth/requests/r1"))).toBe(true));
    expect(screen.getByRole("status")).toHaveTextContent("Opening your notes…");
  });

  it("shows exactly what is being connected", async () => {
    api();
    renderApp("/consent?request=r1");
    expect(await screen.findByRole("heading", { name: "Connect Claude · claude.ai?" })).toBeInTheDocument();
    expect(screen.getByText(/wants to use your connection/)).toHaveTextContent("Claude · claude.ai (claude.ai) wants to use your connection Work:");
    expect(screen.getByText("Arbeit: read and write")).toBeInTheDocument();
    expect(screen.getByText("Privat: read")).toBeInTheDocument();
    expect(screen.getByText("It returns to claude.ai afterwards.")).toBeInTheDocument();
    expect(screen.queryByText(/registered itself/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Expires/)).not.toBeInTheDocument();
  });

  it("shows maintain, in the warning colour", async () => {
    api({ "GET /api/oauth/requests/r1": () => json(200, { ...view, connection: { ...view.connection, vaults: { Arbeit: "maintain", Privat: "read" } } }) });
    renderApp("/consent?request=r1");
    const maintain = await screen.findByText("read, write and maintain");
    expect(maintain).toHaveClass("text-warning");
    expect(maintain.closest("li")).toHaveTextContent("Arbeit: read, write and maintain");
    expect(screen.getByText("Privat: read")).toBeInTheDocument();
  });

  it("shows a right that her role caps as what it acts as", async () => {
    const capped = { ...view.connection, vaults: { Gartenarbeit: "write", Privat: "read" }, actsAs: { Gartenarbeit: "read" } };
    api({ "GET /api/oauth/requests/r1": () => json(200, { ...view, connection: capped }) });
    renderApp("/consent?request=r1");
    const shared = (await screen.findByText(/^Gartenarbeit:/)).closest("li")!;
    expect(shared).toHaveTextContent("Gartenarbeit: write, acts as read while you can only read Gartenarbeit");
    expect(shared.querySelector("em")).toHaveTextContent("Gartenarbeit");
    expect(screen.getByText(/^Privat:/).closest("li")).toHaveTextContent(/^Privat: read$/);
  });

  it("shows May publish on the consent page when set", async () => {
    api({ "GET /api/oauth/requests/r1": () => json(200, { ...view, connection: { ...view.connection, publish: ["Arbeit"] } }) });
    renderApp("/consent?request=r1");
    expect(await screen.findByText("Arbeit: read and write · may publish")).toBeInTheDocument();
    expect(screen.getByText("Privat: read")).toBeInTheDocument();
  });

  it("shows Skills among the connection's vaults", async () => {
    api({ "GET /api/oauth/requests/r1": () => json(200, { ...view, connection: { ...view.connection, vaults: { Skills: "read", Arbeit: "write" } } }) });
    renderApp("/consent?request=r1");
    expect(await screen.findByText("Skills: read")).toBeInTheDocument();
    expect(screen.getByText("Arbeit: read and write")).toBeInTheDocument();
  });

  it("warns about an app that registered itself and shows the expiry", async () => {
    api({ "GET /api/oauth/requests/r1": () => json(200, { ...view, client: { ...view.client, verified: false }, connection: { ...view.connection, expiresAt: "2026-12-01T09:00:00Z" } }) });
    renderApp("/consent?request=r1");
    expect(await screen.findByText("This app registered itself; Kumbu² can't confirm who made it.")).toBeInTheDocument();
    expect(screen.getByText("Expires 1 Dec 2026")).toBeInTheDocument();
  });

  it("says when it renews a connection", async () => {
    api({ "GET /api/oauth/requests/r1": () => json(200, { ...view, renewal: true }) });
    renderApp("/consent?request=r1");
    expect(await screen.findByRole("heading", { name: "Renew Work for Claude · claude.ai?" })).toBeInTheDocument();
    expect(screen.getByText("This renews the connection with the same vaults and rights.")).toBeInTheDocument();
  });

  it("tries once more when a vault was just re-encrypted", async () => {
    let calls = 0;
    api({
      "GET /api/oauth/requests/r1": () => (++calls === 1 ? json(503, { error: "This vault was just re-encrypted; try again." }) : json(200, view)),
    });
    renderApp("/consent?request=r1");
    expect(await screen.findByRole("heading", { name: "Connect Claude · claude.ai?" }, { timeout: 3000 })).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it("allow navigates to the redirect", async () => {
    const fetch = api();
    renderApp("/consent?request=r1");
    await userEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(redirect));
    const [post] = decisions(fetch);
    expect(await post.clone().json()).toEqual({ allow: true });
    // No second decision while the browser leaves.
    expect(screen.getByRole("button", { name: "Allow" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deny" })).toBeDisabled();
  });

  it("deny navigates with the denial", async () => {
    const fetch = api();
    renderApp("/consent?request=r1");
    await userEvent.click(await screen.findByRole("button", { name: "Deny" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(redirect));
    expect(await decisions(fetch)[0].clone().json()).toEqual({ allow: false });
  });

  it("shows why a decision failed and lets the user try again", async () => {
    api({ "POST /api/oauth/requests/r1/decision": () => json(404, { error: expired }) });
    renderApp("/consent?request=r1");
    await userEvent.click(await screen.findByRole("button", { name: "Allow" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(expired);
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Allow" })).toBeEnabled();
  });

  it("Signs_in_first_and_comes_back_to_the_same_request", async () => {
    let signedIn = false;
    api({
      "GET /api/session": () => (signedIn ? json(200, { user, previousSignInAt: null }) : json(401, { error: "Sign in first." })),
      "POST /api/session": () => {
        signedIn = true;
        return json(200, { user, previousSignInAt: null });
      },
    });
    const router = renderApp("/consent?request=r1");
    await screen.findByRole("button", { name: "Sign in" });
    expect(path(router)).toBe("/signin?next=%2Fconsent%3Frequest%3Dr1");
    expect(safeNext("/consent?request=r1")).toBe("/consent?request=r1");
    await userEvent.type(screen.getByLabelText("Username"), "ada");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Allow" })).toBeInTheDocument();
    expect(path(router)).toBe("/consent?request=r1");
  });

  it.each([expired, "The app could not be identified any more; start the connection again in the app."])(
    "An_expired_request_says_to_start_again: %s",
    async (message) => {
      api({ "GET /api/oauth/requests/r1": () => json(404, { error: message }) });
      renderApp("/consent?request=r1");
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Allow" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();
    },
  );

  it("the plain mcp address explains connections", async () => {
    const fetch = api({ "GET /api/oauth/requests/r1": () => json(200, { ...view, connection: null, problem: "not_a_connection" }) });
    renderApp("/consent?request=r1");
    expect(await screen.findByText("This address isn't a connection. In Kumbu², open Access → Connect an app, and use the connector URL it shows.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Allow" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back to claude.ai" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(redirect));
    expect(await decisions(fetch)[0].clone().json()).toEqual({ allow: false });
  });

  it("another account's request offers sign-out, which forgets the last note", async () => {
    const key = `kumbu.lastNote.${await userKey(user.id)}`;
    localStorage.setItem(key, "/Work/inbox.md");
    let signedOut = false;
    const fetch = api({
      "GET /api/oauth/requests/r1": () => json(404, { error: otherAccount, type: "other-account" }),
      "GET /api/session": () => (signedOut ? json(401, { error: "Sign in first." }) : json(200, { user, previousSignInAt: null })),
      "DELETE /api/session": () => {
        signedOut = true;
        return noContent();
      },
    });
    const router = renderApp("/consent?request=r1");
    expect(await screen.findByText(otherAccount)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Allow" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(path(router)).toBe("/signin?next=%2Fconsent%3Frequest%3Dr1"));
    expect(fetch.mock.calls.some(([r]) => (r as Request).method === "DELETE" && (r as Request).url.endsWith("/api/session"))).toBe(true);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("its sign-out locks the offline copy in every tab", async () => {
    const mirror = { header: { copy: "c1", slot: { id: "s1", token: "tok-ada" } }, locked: false, lock: vi.fn(), lockEverywhere: vi.fn() };
    useOfflineCopy.getState().set(mirror.header as never, mirror as unknown as SealedMirror);
    let signedOut = false;
    api({
      "GET /api/oauth/requests/r1": () => json(404, { error: otherAccount, type: "other-account" }),
      "GET /api/session": () => (signedOut ? json(401, { error: "Sign in first." }) : json(200, { user, previousSignInAt: null })),
      "DELETE /api/session": () => ((signedOut = true), noContent()),
    });
    renderApp("/consent?request=r1");
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(mirror.lockEverywhere).toHaveBeenCalled());
    expect(useOfflineCopy.getState().mirror).toBeNull();
  });

  it("an expired request offers no sign-out", async () => {
    api({ "GET /api/oauth/requests/r1": () => json(404, { error: expired }) });
    renderApp("/consent?request=r1");
    expect(await screen.findByText(expired)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
  });

  it.each([
    ["revoked", "This connection was revoked. Make a new connection in Kumbu² and add its URL in the app."],
    ["expired", "This connection expired. Make a new connection in Kumbu² and add its URL in the app."],
  ])("a %s connection says so", async (problem, text) => {
    api({ "GET /api/oauth/requests/r1": () => json(200, { ...view, problem }) });
    renderApp("/consent?request=r1");
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Allow" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it.each([
    ["unknown_client", "The app could not be identified, so Kumbu² can't connect it."],
    ["invalid_redirect_uri", "The app asked to return to an address it didn't register. Nothing was connected."],
    ["temporarily_unavailable", "Too many apps are being identified right now; try again in a minute. Nothing was connected."],
    ["server_error", "The app's request could not be used. Nothing was connected."],
  ])("errors before the app is trusted stay here: %s", async (code, text) => {
    const fetch = fakeApi({});
    renderApp(`/consent?error=${code}`);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["not_public_client", "In the app's OAuth settings, choose dynamic client registration (DCR) instead."],
    ["bad_jwks_uri", "The app's signing keys aren't published in a way Kumbu² accepts"],
    ["unreachable", "or found it invalid (unreachable)"],
    ["something_new", "The app could not be identified, so Kumbu² can't connect it."],
  ])("a refused app description says why: %s", async (reason, text) => {
    fakeApi({});
    renderApp(`/consent?error=unknown_client&reason=${reason}`);
    expect(await screen.findByText((content) => content.includes(text))).toBeInTheDocument();
  });

  it("keeps nothing in browser storage", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    api();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp("/consent?request=r1", queryClient);
    await userEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(setItem).not.toHaveBeenCalled();
    expect(Object.keys(localStorage)).toEqual([]);
    expect(Object.keys(sessionStorage)).toEqual([]);
    // Neither the view nor the decision (it holds the code) outlives the page: both have gcTime 0.
    cleanup();
    await waitFor(() => {
      expect(queryClient.getQueryCache().findAll({ queryKey: ["consent"] })).toEqual([]);
      expect(queryClient.getMutationCache().getAll()).toEqual([]);
    });
  });

  describe("May fetch from the web", () => {
    const session = (curl: boolean) => () => json(200, { user, previousSignInAt: null, curlEnabled: curl });

    it("offers the switch, off, and allows with it", async () => {
      const fetch = api({ "GET /api/session": session(true), "GET /api/oauth/requests/r1": () => json(200, { ...view, connection: { ...view.connection, mayFetch: false } }) });
      renderApp("/consent?request=r1");
      const fetchSwitch = await screen.findByRole("switch", { name: "May fetch from the web" });
      expect(fetchSwitch).not.toBeChecked();
      await userEvent.click(fetchSwitch);
      await userEvent.click(screen.getByRole("button", { name: "Allow" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith(redirect));
      expect(await decisions(fetch)[0].clone().json()).toEqual({ allow: true, mayFetch: true });
    });

    it("starts from what a renewed connection has", async () => {
      api({ "GET /api/session": session(true), "GET /api/oauth/requests/r1": () => json(200, { ...view, renewal: true, connection: { ...view.connection, mayFetch: true } }) });
      renderApp("/consent?request=r1");
      expect(await screen.findByRole("switch", { name: "May fetch from the web" })).toBeChecked();
    });

    it("offers no switch where the server doesn't fetch", async () => {
      const fetch = api({ "GET /api/session": session(false) });
      renderApp("/consent?request=r1");
      await userEvent.click(await screen.findByRole("button", { name: "Allow" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith(redirect));
      expect(screen.queryByRole("switch", { name: "May fetch from the web" })).not.toBeInTheDocument();
      expect(await decisions(fetch)[0].clone().json()).toEqual({ allow: true });
    });
  });
});
