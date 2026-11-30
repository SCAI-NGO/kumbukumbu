// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryListContext, type ListedQuery } from "../queries/queryList";
import { routes } from "../router";
import { startOver } from "../shell/lastNote";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, user } from "../test/app";

const DUE = "---\ntype: query\nparams:\n  days:\n    type: number\n    required: true\n---\n# Due soon\n\n```base\nviews:\n  - type: table\n    name: All\n```\n";
const listed: ListedQuery[] = [
  { path: "/Work/Queries/Due.md", title: "Due soon", sentence: "What is due.", params: [{ name: "days", type: "number", required: true }] },
  { path: "/Work/Queries/Everyone.md", title: "Everyone", sentence: null, params: [] },
];

beforeEach(() => {
  window.innerWidth = 390;
  localStorage.clear();
  startOver();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

async function openPalette() {
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    "GET /api/notes/*": (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      return json(200, { path, content: path.endsWith("Due.md") ? DUE : `Text of ${path}.`, version: "v1", lastWriter: "ada", lastWriteAt: "2026-11-17T09:00:00Z" });
    },
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/skills/marketplaces": () => json(200, { enabled: false, marketplaces: [] }),
    "POST /api/ws-ticket": () => json(503, { error: "later" }),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
  });
  const router = createMemoryRouter(routes, { initialEntries: ["/notes/Work/inbox.md"] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <QueryListContext.Provider value={{ use: (vaults) => (vaults.includes("Work") ? listed : null) }}>
        <RouterProvider router={router} />
      </QueryListContext.Provider>
    </QueryClientProvider>,
  );
  await screen.findByText("Text of /Work/inbox.md.");
  await userEvent.click(screen.getByRole("button", { name: "Favourites and commands (Ctrl+P)" }));
  await screen.findByRole("dialog", { name: "Favourites and commands" });
  return router;
}

const palette = () => screen.getByRole("dialog", { name: "Favourites and commands" });
const options = () => within(palette()).queryAllByRole("option").map((o) => o.getAttribute("aria-label"));

describe("Run query… in the palette (Q2)", () => {
  it("lists the queries, what they ask for beside them", async () => {
    await openPalette();
    await userEvent.type(within(palette()).getByRole("combobox"), "run query");
    await userEvent.keyboard("{Enter}");
    expect(within(palette()).getByRole("combobox", { name: "Find a query to run" })).toHaveValue("");
    expect(options()).toEqual(["Due soon, Work / Queries · asks for days", "Everyone, Work / Queries"]);
  });

  it("opens a query that asks for nothing", async () => {
    const router = await openPalette();
    await userEvent.type(within(palette()).getByRole("combobox"), "run query");
    await userEvent.keyboard("{Enter}");
    await userEvent.type(within(palette()).getByRole("combobox"), "every");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(useEditor.getState().currentPath).toBe("/Work/Queries/Everyone.md"));
    expect(router.state.location.search).toBe("");
  });

  it("asks for a query's arguments in a small form, and opens it with them in the address", async () => {
    const router = await openPalette();
    await userEvent.type(within(palette()).getByRole("combobox"), "run query");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(within(palette()).getByRole("option", { name: /^Due soon/ }));
    const form = await within(palette()).findByRole("region", { name: "Run Due soon" });
    await userEvent.click(within(form).getByRole("button", { name: "Run" }));
    expect(within(form).getByText("Fill in days to run it.")).toBeInTheDocument();
    await userEvent.type(within(form).getByLabelText(/days/), "7{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Queries/Due.md"));
    expect(router.state.location.search).toBe("?days=7");
    expect(screen.queryByRole("dialog", { name: "Favourites and commands" })).not.toBeInTheDocument();
  });
});
