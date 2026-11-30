// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryListContext } from "../queries/queryList";
import { serverQueryList } from "../queries/serverQueryList";
import { routes } from "../router";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, user } from "../test/app";

const entry = (path: string, kind = "note", mediaType = "text/markdown") => ({ name: path.split("/").at(-1)!, path, size: 10, kind, mediaType, version: `v-${path}` });
const tree = {
  damaged: 0,
  root: { name: "Work", path: "/Work", folders: [], notes: [entry("/Work/All.base", "file", "text/plain"), entry("/Work/Due.md"), entry("/Work/plan.md")] },
};

const drawer = () => screen.getByRole("dialog", { name: "File tree" });

beforeEach(() => {
  window.innerWidth = 390;
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("queries in the tree (Q3)", () => {
  it("marks query notes and .base files with the query icon, and says so", async () => {
    fakeApi({
      "GET /api/session": () => json(200, { user, previousSignInAt: null }),
      "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal" }]),
      "GET /api/embeddings": () => json(200, []),
      "GET /api/vaults/Work/tree": () => json(200, tree),
      "GET /api/vaults/Work/queries": () => json(200, [{ path: "All.base", title: "All", sentence: null, params: [] }, { path: "Due.md", title: "Due", sentence: "What is due.", params: [] }]),
      "GET /api/notes/*": () => json(200, { path: "/Work/plan.md", content: "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
      "GET /api/links/*": () => json(200, []),
      "GET /api/backlinks/*": () => json(200, []),
      "GET /api/changes": () => json(200, []),
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <QueryListContext.Provider value={serverQueryList}>
          <RouterProvider router={createMemoryRouter(routes, { initialEntries: ["/notes/Work/plan.md"] })} />
        </QueryListContext.Provider>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await within(drawer()).findByText("plan");
    expect(await within(drawer()).findByRole("button", { name: "Due (query)" })).toHaveAttribute("data-query");
    expect(within(drawer()).getByRole("button", { name: "All.base (query)" })).toHaveAttribute("data-query");
    expect(within(drawer()).getByRole("button", { name: "plan" })).not.toHaveAttribute("data-query");
  });
});
