// SPDX-License-Identifier: AGPL-3.0-or-later
// A note whose Read view fails to render takes its own place only: the shell stays, and the app doesn't start in it again.
import "fake-indexeddb/auto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { userKey } from "eidolon-core/store/mirror";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "../components/AppError";
import { useDiscreet } from "../discreet/state";
import { useOfflineCopy } from "../offline/copy";
import { lockCopy } from "../offline/mode";
import { browserPorts } from "../offline/ports";
import { fakeRunner, RunnerContext } from "../queries/fakeRunner";
import { projects, viewRun } from "../queries/testFixtures";
import { routes } from "../router";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, user } from "../test/app";
import { startOver } from "./lastNote";

/** What fails to render: one base block, the note's whole Read view, or nothing. */
let failing: "block" | "note" | null = null;
vi.mock("../queries/noteQuery", async (load) => {
  const real = await load<typeof import("../queries/noteQuery")>();
  return {
    ...real,
    NoteBaseBlock: (props: Parameters<typeof real.NoteBaseBlock>[0]) => {
      if (failing === "block") throw new Error("A block that can't render");
      return real.NoteBaseBlock(props);
    },
    NoteQuery: (props: Parameters<typeof real.NoteQuery>[0]) => {
      if (failing === "note") throw new Error("A note that can't render");
      return real.NoteQuery(props);
    },
  };
});

const BAD = "/Work/dash.md";
const GOOD = "/Work/inbox.md";
const contents: Record<string, string> = {
  [BAD]: ["# Dash", "", "Before.", "", "```base", "views:", "  - type: table", "    name: A", "```", "", "After."].join("\n"),
  [GOOD]: "Text.",
};
const runner = fakeRunner({ [BAD]: { views: { A: viewRun(projects) } } });
const note = (path: string) => ({ name: path.split("/").at(-1)!, path, size: 10 });
const tree = { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [note(GOOD), note(BAD)] } };

let key = "";
beforeAll(async () => {
  key = `kumbu.lastNote.${await userKey(user.id)}`;
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  window.addEventListener("error", quiet);
});

afterEach(async () => {
  failing = null;
  cleanup();
  window.removeEventListener("error", quiet);
  vi.restoreAllMocks();
  await lockCopy();
  useOfflineCopy.getState().clear();
  useSession.getState().reset();
  useEditor.getState().reset();
  useDiscreet.getState().reset();
  localStorage.clear();
  await (await browserPorts()).storage.write({ removePrefix: [""] });
  startOver();
});

function quiet(e: ErrorEvent) {
  e.preventDefault();
}

function api() {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, discreet: { revealed: false, until: null } }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, tree),
    "GET /api/notes/*": (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      return json(200, { path, content: contents[path] ?? "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" });
    },
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/*": () => json(404, { error: "Not found" }),
    "POST /api/*": () => json(404, { error: "Not found" }),
  });
}

function start(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RunnerContext.Provider value={runner}>
        <RouterProvider router={router} />
      </RunnerContext.Provider>
    </QueryClientProvider>,
  );
  return router;
}

/** A new page load: the tab's memory gone, the browser's storage kept. */
function reload() {
  cleanup();
  useSession.getState().reset();
  useEditor.getState().reset();
  startOver();
}

describe("A note that fails to render", () => {
  it("loses only the block that failed: the rest of the note and the shell stay", async () => {
    api();
    failing = "block";
    start("/notes/Work/dash.md");
    expect(await screen.findByText(/This block couldn't be shown/, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("Before.")).toBeInTheDocument();
    expect(screen.getByText("After.")).toBeInTheDocument();
    expect(screen.getByTestId("shell")).toBeInTheDocument();
    expect(screen.queryByText("This page didn't load")).not.toBeInTheDocument();
  });

  it("loses only its Read view, and the next start doesn't open it again", async () => {
    api();
    failing = "note";
    start("/notes/Work/dash.md");
    expect(await screen.findByText(/This note couldn't be shown in Read mode/, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByTestId("shell")).toBeInTheDocument();
    expect(screen.queryByText("This page didn't load")).not.toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem(key)).toBeNull());

    reload();
    failing = null;
    const router = start("/");
    await screen.findByTestId("shell");
    await new Promise((r) => setTimeout(r, 100));
    expect(router.state.location.pathname).toBe("/");
  });

  it("a kept note that fails is forgotten too", async () => {
    api();
    localStorage.setItem(key, BAD);
    failing = "note";
    const router = start("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/dash.md"));
    expect(await screen.findByText(/This note couldn't be shown in Read mode/, undefined, { timeout: 3000 })).toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
  });
});

describe("The error page", () => {
  it("offers the way to the vaults, without the note the app would start in", async () => {
    api();
    const open = vi.spyOn(page, "open").mockImplementation(() => {});
    localStorage.setItem(key, GOOD);
    const router = createMemoryRouter(
      [
        {
          errorElement: <ErrorPage />,
          children: [{ path: "/", element: <Failing /> }],
        },
      ],
      { initialEntries: ["/"] },
    );
    useSession.setState({ user } as never);
    render(<RouterProvider router={router} />);
    await userEvent.click(await screen.findByRole("button", { name: "Open the vaults" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith("/"));
    expect(localStorage.getItem(key)).toBeNull();
  });
});

import { RouteError as ErrorPage } from "../components/AppError";

function Failing(): never {
  throw new Error("A page that can't render");
}
