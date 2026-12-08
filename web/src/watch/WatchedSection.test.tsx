// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";
import { FakeSocket } from "../test/socket";
import { useSeenOnOpen, type WatchesView } from "./api";

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const watched: WatchesView = {
  count: 4,
  watches: [
    { vault: "Work", path: "Projects", kind: "folder", count: 3, notes: [{ path: "Projects/b.md", count: 2 }, { path: "Projects/a.md", count: 1 }] },
    { vault: "Work", path: "plan.md", kind: "note", count: 1 },
    { vault: "Work", path: "quiet.md", kind: "note", count: 0 },
    { vault: "Work", path: "old.md", kind: "note", count: 0, gone: true },
  ],
};

const vault = (name: string) => ({ name, notes: 4, embeddings: "internal", canWrite: true, level: "owner" });

function api(watches: WatchesView, extra: Parameters<typeof fakeApi>[0] = {}) {
  const whatsOn = { items: [], count: 0, overdue: false, vaults: [], couldntRead: 0, couldntReadVaults: [], today: "2026-11-12" };
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [vault("Work")]),
    "GET /api/calendar/whats-on": () => json(200, whatsOn),
    "GET /api/watches": () => json(200, watches),
    "GET /api/vaults/*": (r) => {
      const [, , , name, what] = new URL(r.url).pathname.split("/").map(decodeURIComponent);
      if (what === "publications") return json(200, { publications: [], unpublishable: [] });
      return json(200, { damaged: 0, root: { name, path: `/${name}`, folders: [], notes: [] } });
    },
    "GET /api/embeddings": () => json(200, []),
    ...extra,
  });
}

const page = () => screen.findByRole("dialog", { name: "Me" });

describe("What's on › Watched", () => {
  it("lists each watch with its count, a folder unfolding to its changed notes, and a deletion once", async () => {
    api(watched);
    renderApp("/me/whats-on");
    const section = await within(await page()).findByRole("region", { name: "Watched" });
    expect(within(section).getByRole("link", { name: /plan.*1 change/ })).toHaveAttribute("href", "/notes/Work/plan.md");
    expect(within(section).getByRole("link", { name: /quiet.*Nothing new since you last looked/ })).toBeInTheDocument();
    expect(within(section).getByText("Deleted, so no longer watched")).toBeInTheDocument();
    expect(within(section).queryByRole("link", { name: /old/ })).toBeNull();

    await userEvent.click(within(section).getByText("Projects"));
    const notes = within(section).getByRole("list", { name: "Changed notes in Projects" });
    expect(within(notes).getAllByRole("link").map((l) => l.textContent)).toEqual(["b2 changes", "a1 change"]);
    expect(within(notes).getByRole("link", { name: /^b/ })).toHaveAttribute("href", "/notes/Work/Projects/b.md");
  });

  it("marks a whole folder seen", async () => {
    const seen = vi.fn((_path: string) => noContent());
    api(watched, { "POST /api/watches/seen/*": (r) => seen(new URL(r.url).pathname) });
    renderApp("/me/whats-on");
    const section = await within(await page()).findByRole("region", { name: "Watched" });
    await userEvent.click(within(section).getByText("Projects"));
    await userEvent.click(within(section).getByRole("button", { name: "Mark all seen" }));
    await waitFor(() => expect(seen).toHaveBeenCalledWith("/api/watches/seen/Work/Projects"));
  });

  it("is not there while nothing is watched", async () => {
    const fetch = api({ watches: [], count: 0 });
    renderApp("/me/whats-on");
    await within(await page()).findByText("Nothing on. Enjoy it.");
    await waitFor(() => expect(fetch.mock.calls.some(([r]) => new URL(r.url).pathname === "/api/watches")).toBe(true));
    expect(screen.queryByRole("region", { name: "Watched" })).toBeNull();
  });
});

describe("useSeenOnOpen", () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
  );

  it("marks the note seen when a watch counts its changes, its own or a folder's", async () => {
    const seen = vi.fn((_path: string) => noContent());
    fakeApi({ "GET /api/watches": () => json(200, watched), "POST /api/watches/seen/*": (r) => seen(new URL(r.url).pathname) });
    renderHook(() => useSeenOnOpen("/Work/Projects/b.md"), { wrapper });
    await waitFor(() => expect(seen).toHaveBeenCalledWith("/api/watches/seen/Work/Projects/b.md"));
  });

  it("asks nothing for a note no watch counts", async () => {
    const fetch = fakeApi({ "GET /api/watches": () => json(200, watched) });
    renderHook(() => useSeenOnOpen("/Work/quiet.md"), { wrapper });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
