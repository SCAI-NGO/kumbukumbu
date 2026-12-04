// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const recentItem = (path: string, vault: string) => ({
  path,
  vault,
  title: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, ""),
  folder: path.split("/").slice(1, -1).join("/"),
  kind: "note",
  flag: null,
  writer: "Bob",
  writerKind: "user",
  writtenAt: minutesAgo(10),
});
const trashed = { path: "/Work/old.md", version: "t1", deletedAt: minutesAgo(60), deletedBy: "liz", expiresAt: new Date(Date.now() + 29 * 86_400_000).toISOString(), lines: 1, size: 4 };

function api(curl = false) {
  const asked: URLSearchParams[] = [];
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, curlEnabled: curl }),
    "GET /api/vaults": () => json(200, ["Home", "Work"].map((name) => ({ name, notes: 3, embeddings: "internal", canWrite: true, level: "owner" }))),
    "GET /api/vaults/Work/trash": () => json(200, { retentionDays: 30, notes: [trashed] }),
    "GET /api/recent": (r) => {
      asked.push(new URL(r.url).searchParams);
      return json(200, { items: [recentItem("/Work/Pump/Plan.md", "Work")], more: false, vaults: ["Home", "Work"] });
    },
    "GET /api/vaults/Work/fetches": () => json(200, { days: 7, summary: [], entries: [] }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
  });
  return { asked };
}

const hub = () => screen.findByRole("dialog", { name: /History · Work/ });

describe("the History hub", () => {
  it("is one window for a vault, with its tabs and the trash's count, the fetch log apart where the server fetches", async () => {
    api(true);
    renderApp("/history/Work");
    const window = await hub();
    const nav = within(window).getByRole("navigation", { name: "History · Work" });
    await within(nav).findByRole("link", { name: "Trash 1" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual(["Changes", "Activity", "Checkpoints", "Trash 1", "Access", "Fetch log"]);
    expect(within(nav).getByRole("link", { name: "Changes" })).toHaveAttribute("aria-current", "page");
    expect(nav.querySelector("hr")).not.toBeNull();
  });

  it("has no Fetch log where the server doesn't fetch", async () => {
    api(false);
    renderApp("/history/Work/changes");
    const nav = within(await hub()).getByRole("navigation", { name: "History · Work" });
    await within(nav).findByRole("link", { name: "Trash 1" });
    expect(within(nav).queryByRole("link", { name: "Fetch log" })).not.toBeInTheDocument();
  });

  it("lists the vault's changes alone, the other vaults switched off", async () => {
    const { asked } = api();
    renderApp("/history/Work/changes");
    const changes = await within(await hub()).findByRole("region", { name: "Changes" });
    expect(within(changes).getByRole("listitem", { name: "Plan" })).toHaveTextContent("Work/Pump · Bob · 10 minutes ago");
    expect(asked.at(-1)!.getAll("skip")).toEqual(["Home"]);
  });

  it("takes the fetch log's old address to its tab", async () => {
    api(true);
    const router = renderApp("/fetches/Work");
    await waitFor(() => expect(router.state.location.pathname).toBe("/history/Work/fetch-log"));
    expect(await within(await hub()).findByText("No fetches in the last 7 days.")).toBeInTheDocument();
  });

  it("goes to the Trash tab", async () => {
    api();
    const router = renderApp("/history/Work/changes");
    await hub();
    await userEvent.click(await within(screen.getByRole("navigation", { name: "History · Work" })).findByRole("link", { name: "Trash 1" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/history/Work/trash"));
    expect(await screen.findByRole("listitem", { name: "old" })).toBeInTheDocument();
  });
});
