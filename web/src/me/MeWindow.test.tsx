// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const nothingOn = { items: [], count: 0, overdue: false, vaults: [], couldntRead: 0, couldntReadVaults: [], today: "2026-11-13" };

function api(publishEnabled = true) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, publishEnabled }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/calendar/whats-on": () => json(200, nothingOn),
    "GET /api/publications": () => json(200, []),
    "GET /api/callouts": () => json(200, { callouts: [], near: [], types: {}, more: 0 }),
    "GET /api/vault-events": () => json(200, []),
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

const me = () => screen.findByRole("dialog", { name: "Me" });
const nav = async () => within(await me()).getByRole("navigation", { name: "Me" });

describe("the Me window", () => {
  it("has What's on, Tasks, Published, Callouts, Agent changes, Access history, Activity and Background jobs, in that order, and moving between them replaces", async () => {
    api();
    const router = renderApp(["/", "/me/whats-on"]);
    const tabs = await nav();
    expect(within(tabs).getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["What's on", "/me/whats-on"],
      ["Tasks", "/me/tasks"],
      ["Published", "/me/published"],
      ["Callouts", "/me/callouts"],
      ["Agent changes", "/me/proposals"],
      ["Access history", "/me/access-history"],
      ["Activity", "/me/activity"],
      ["Background jobs", "/me/jobs"],
    ]);
    expect(within(tabs).getByRole("link", { name: "What's on" })).toHaveAttribute("aria-current", "page");

    await userEvent.click(within(tabs).getByRole("link", { name: "Callouts" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/me/callouts"));
    expect(router.state.historyAction).toBe("REPLACE");
    // The router's state moves at once, the window renders the navigation later.
    await waitFor(() => expect(within(tabs).getByRole("link", { name: "Callouts" })).toHaveAttribute("aria-current", "page"));

    // One history entry for the whole window: Back leaves it.
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Me" })).not.toBeInTheDocument());
  });

  it("is the Settings window's kind: robust, with its navigation column", async () => {
    api();
    renderApp("/me/published");
    const window = await me();
    expect(window).toHaveAttribute("data-frame", "robust");
    expect(within(await nav()).getByRole("link", { name: "Published" })).toHaveAttribute("aria-current", "page");
  });

  it("leaves Published out while the server doesn't publish, unless it is the tab shown", async () => {
    api(false);
    renderApp("/me/whats-on");
    const tabs = await nav();
    await waitFor(() => expect(within(tabs).getAllByRole("link").map((l) => l.textContent)).toEqual(["What's on", "Tasks", "Callouts", "Agent changes", "Access history", "Activity", "Background jobs"]));
    cleanup();
    api(false);
    renderApp("/me/published");
    expect(within(await nav()).getByRole("link", { name: "Published" })).toHaveAttribute("aria-current", "page");
  });

  it("closes on Escape", async () => {
    api();
    const router = renderApp(["/", "/me/whats-on"]);
    await me();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Me" })).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe("/");
  });

  it.each([
    ["/me", "/me/whats-on", ""],
    ["/whats-on?tag=kumbu", "/me/whats-on", "?tag=kumbu"],
    ["/published", "/me/published", ""],
    ["/callouts", "/me/callouts", ""],
  ])("takes the older address %s to its tab", async (from, to, search) => {
    api();
    const router = renderApp(from);
    await me();
    await waitFor(() => expect(router.state.location.pathname).toBe(to));
    expect(router.state.location.search).toBe(search);
  });
});
