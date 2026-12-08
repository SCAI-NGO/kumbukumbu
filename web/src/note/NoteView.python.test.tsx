// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { fakeRunner, RunnerContext } from "../queries/fakeRunner";
import { routes } from "../router";
import { fakeApi, json, navigateAway, user } from "../test/app";
import { source as sourceOf } from "../test/source";

type Session = import("../python/session").PythonSession;

/** The real sessions (no Worker starts until a run), with the ones that ended. */
const held = vi.hoisted(() => ({ disposed: new Set<unknown>() }));
vi.mock("../python/session", async (actual) => {
  const real = await actual<typeof import("../python/session")>();
  return {
    ...real,
    sessionFor: (notePath: string, run: Parameters<typeof real.sessionFor>[1]) => {
      const h = real.sessionFor(notePath, run);
      const dispose = h.session.dispose;
      h.session.dispose = () => {
        held.disposed.add(h.session);
        dispose();
      };
      return h;
    },
  };
});
const BUDGET = "/Work/Budget.md";
const content = "# Budget\n\n```python\ndf = 1\n```\n\n```python\ndf + 1\n```\n";
const noteView = (path: string, text: string) => ({ path, content: text, version: "v1", lastWriter: "ada", lastWriteAt: "2026-11-30T09:00:00Z" });

/** A browser that runs module Workers: reading the options' `type` is how a browser says it knows them. */
class ModuleWorker {
  constructor(_url: string, options?: WorkerOptions) {
    void options?.type;
    throw new SyntaxError("Invalid URL");
  }
}

beforeEach(() => {
  held.disposed.clear();
  vi.stubGlobal("Worker", ModuleWorker);
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, pythonEnabled: true }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2 }]),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    [`GET /api/notes${BUDGET}`]: () => json(200, noteView(BUDGET, content)),
    "GET /api/notes/*": (r) => json(200, noteView(decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), "other")),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

/** The note's session as a new holder gets it now; a holder that comes and goes changes nothing while another holds it. */
async function sessionOf(): Promise<Session> {
  const { sessionFor } = await import("../python/session");
  const h = sessionFor(BUDGET, () => ({ result: Promise.resolve({ stopped: true }), stop() {} }) as never);
  h.release();
  return h.session;
}

describe("the note's Python", () => {
  it("lasts from Read mode through the python editor and its closing, and ends when the note is left", async () => {
    // The app's routes with a runner, as App gives them: python blocks run only where queries can.
    const router = createMemoryRouter(routes, { initialEntries: [`/notes${BUDGET}`] });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RunnerContext.Provider value={fakeRunner({})}>
          <RouterProvider router={router} />
        </RunnerContext.Provider>
      </QueryClientProvider>,
    );
    await screen.findByRole("heading", { level: 1, name: "Budget" });
    expect(await screen.findAllByRole("button", { name: "Run" })).toHaveLength(2);
    // The session Read mode's blocks run in: the variables a run defines live in it.
    const read = await sessionOf();

    await userEvent.click(screen.getByRole("button", { name: "Write" }));
    const area = sourceOf(await screen.findByRole("textbox", { name: "Markdown source" }));
    expect(held.disposed.has(read)).toBe(false);
    area.focus();
    area.setSelectionRange(content.indexOf("df + 1"), content.indexOf("df + 1"));
    fireEvent.keyDown(area.el, { key: "Enter", code: "Enter", altKey: true });
    await screen.findByRole("textbox", { name: "Python code (Ctrl+M makes Tab move focus)" });
    // The editor's run goes to the same Python, where `df` is.
    expect(await sessionOf()).toBe(read);

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Python" })).not.toBeInTheDocument());
    expect(held.disposed.has(read)).toBe(false);
    expect(await sessionOf()).toBe(read);

    await navigateAway(router, "/notes/Work/Other.md");
    await waitFor(() => expect(held.disposed.has(read)).toBe(true));
  });
});
