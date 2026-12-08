// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { source as sourceOf, typeInto } from "../test/source";
import { useTabs } from "./store";

const note = (path: string) => ({ name: path.split("/").at(-1)!, path, size: 10 });

/** The window's width: wide (from 1280 px), desktop (from 1024 px) or a phone's. */
let width: "wide" | "desktop" | "phone" = "wide";
const listeners = new Set<() => void>();

type Put = { path: string; content: string };

/** Notes a to d in Work, each `# Note x` and a line linking to the next; `read` is a vault shared for reading. */
function signedIn({ level = "owner" as "owner" | "read", extra = {} as Parameters<typeof fakeApi>[0] } = {}) {
  const puts: Put[] = [];
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 4, embeddings: "internal", ...(level === "read" ? { owner: "liz", level: "read" } : {}) }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () =>
      json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: ["a", "b", "c", "d"].map((n) => note(`/Work/${n}.md`)) } }),
    "GET /api/notes/*": (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      const name = path.slice(6, -3);
      return json(200, { path, content: `# Note ${name}\n\nSee [[next ${name}]].\n`, version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" });
    },
    "PUT /api/notes/*": async (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      const body = (await r.json()) as { content: string };
      puts.push({ path, content: body.content });
      // As the server answers: the note as stored.
      return json(200, { path, content: body.content, version: "v2", lastWriter: "ada", lastWriteAt: "2026-10-25T09:01:00Z", current: true });
    },
    "GET /api/version/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/version".length)), version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": (r) => {
      const name = decodeURIComponent(new URL(r.url).pathname).slice(-4, -3);
      const next = { a: "b", b: "c", c: "d", d: "a" }[name]!;
      return json(200, [{ line: 3, raw: `[[next ${name}]]`, target: `next ${name}`, kind: "note", path: `/Work/${next}.md`, candidates: [] }]);
    },
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    ...extra,
  });
  return puts;
}

const pane = (side: "left" | "right") => screen.getByRole("region", { name: side === "left" ? /^Left pane/ : /^Right pane/ });
const at = (router: ReturnType<typeof renderApp>) => decodeURIComponent(router.state.location.pathname + router.state.location.search);

async function shell(url = "/notes/Work/a.md?beside=Work/b.md", extra: Parameters<typeof fakeApi>[0] = {}) {
  const puts = signedIn({ extra });
  const router = renderApp(url);
  if (url.includes("beside=")) {
    await within(await screen.findByRole("region", { name: /^Right pane/ })).findByRole("heading", { name: /^Note / });
    await within(pane("left")).findByRole("heading", { name: /^Note / });
  } else await screen.findByRole("heading", { name: /^Note / });
  return { router, puts, u: userEvent.setup() };
}

beforeEach(() => {
  width = "wide";
  listeners.clear();
  localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      if (query === "(min-width: 80rem)") return width === "wide";
      if (query === "(min-width: 64rem)") return width !== "phone";
      return false;
    },
    media: query,
    // The width's queries only: CodeMirror listens for print, which a resize doesn't change.
    addEventListener: (_: string, l: () => void) => void (query.includes("width") && listeners.add(l)),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  }));
});

afterEach(() => {
  cleanup();
  useTabs.setState({ tabs: [], active: null, pending: null, entries: {}, user: null, closed: [] });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});


const row = () => screen.getByRole("navigation", { name: "Open tabs" });
const tabNames = () => within(row()).getAllByRole("button", { name: /^(?!Close )/ }).map((b) => b.textContent);
const link = (name: string) => screen.findByRole("link", { name });

describe("tabs", () => {
  it("show no row with one tab; Ctrl+click on a link opens a second tab in front", async () => {
    const { router } = await shell("/notes/Work/a.md");
    expect(screen.queryByRole("navigation", { name: "Open tabs" })).toBeNull();
    fireEvent.click(await link("next a"), { ctrlKey: true });
    await screen.findByRole("heading", { name: "Note b" });
    expect(tabNames()).toEqual(["a", "b"]);
    expect(within(row()).getByRole("button", { name: "b" })).toHaveAttribute("aria-current", "page");
    expect(at(router)).toBe("/notes/Work/b.md");
  });

  it("switch with a click and Alt+PageDown, and a link to a note open in a tab goes to that tab", async () => {
    const { router, u } = await shell("/notes/Work/a.md");
    fireEvent.click(await link("next a"), { ctrlKey: true });
    await screen.findByRole("heading", { name: "Note b" });
    await u.click(within(row()).getByRole("button", { name: "a" }));
    await screen.findByRole("heading", { name: "Note a" });
    await u.keyboard("{Alt>}{PageDown}{/Alt}");
    await screen.findByRole("heading", { name: "Note b" });
    // b links to c: a plain click moves this tab on.
    await u.click(await link("next b"));
    await screen.findByRole("heading", { name: "Note c" });
    expect(tabNames()).toEqual(["a", "c"]);
    expect(at(router)).toBe("/notes/Work/c.md");
  });

  it("follow Back to the tab a step happened in", async () => {
    const { router, u } = await shell("/notes/Work/a.md");
    fireEvent.click(await link("next a"), { ctrlKey: true });
    await screen.findByRole("heading", { name: "Note b" });
    await u.click(within(row()).getByRole("button", { name: "a" }));
    await screen.findByRole("heading", { name: "Note a" });
    await act(() => router.navigate(-1));
    await screen.findByRole("heading", { name: "Note b" });
    expect(within(row()).getByRole("button", { name: "b" })).toHaveAttribute("aria-current", "page");
  });

  it("close with ✕, showing the neighbour; one left, the row goes", async () => {
    const { u } = await shell("/notes/Work/a.md");
    fireEvent.click(await link("next a"), { ctrlKey: true });
    await screen.findByRole("heading", { name: "Note b" });
    await u.click(within(row()).getByRole("button", { name: "Close b" }));
    await screen.findByRole("heading", { name: "Note a" });
    expect(screen.queryByRole("navigation", { name: "Open tabs" })).toBeNull();
  });

  it("keep Write mode and what was typed: leaving saves, coming back writes again", async () => {
    const { puts, u } = await shell("/notes/Work/a.md");
    fireEvent.click(await link("next a"), { ctrlKey: true });
    await screen.findByRole("heading", { name: "Note b" });
    act(() => void useEditor.getState().setMode("write"));
    await typeInto(u, " more", {}, sourceOf(await screen.findByRole("textbox", { name: "Markdown source" })));
    await u.click(within(row()).getByRole("button", { name: "a" }));
    await screen.findByRole("heading", { name: "Note a" });
    expect(puts.some((p) => p.path === "/Work/b.md" && p.content.includes("more"))).toBe(true);
    await u.click(within(row()).getByRole("button", { name: "b" }));
    expect(await screen.findByRole("textbox", { name: "Markdown source" })).toBeInTheDocument();
  });

  it("are kept on this device and come back on reload", async () => {
    await shell("/notes/Work/a.md");
    fireEvent.click(await link("next a"), { ctrlKey: true });
    await screen.findByRole("heading", { name: "Note b" });
    cleanup();
    useTabs.setState({ tabs: [], active: null, pending: null, entries: {}, user: null, closed: [] });
    useEditor.getState().reset();
    renderApp("/notes/Work/a.md");
    await screen.findByRole("heading", { name: "Note a" });
    expect(tabNames()).toEqual(["a", "b"]);
    expect(within(row()).getByRole("button", { name: "a" })).toHaveAttribute("aria-current", "page");
  });

  it("open a tree row in a new tab with a middle-click", async () => {
    await shell("/notes/Work/a.md");
    const tree = screen.getByRole("complementary", { name: "File tree" });
    fireEvent(within(tree).getByRole("button", { name: "c" }), new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    await screen.findByRole("heading", { name: "Note c" });
    expect(tabNames()).toEqual(["a", "c"]);
  });

  it("close a background tab whose note was deleted, with a toast", async () => {
    await shell("/notes/Work/a.md");
    fireEvent.click(await link("next a"), { ctrlKey: true });
    await screen.findByRole("heading", { name: "Note b" });
    act(() => useEditor.getState().forgetNote("/Work/a.md"));
    expect(await screen.findByText("“a” was deleted, so its tab closed.")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Open tabs" })).toBeNull();
  });

  it("are not shown on a phone", async () => {
    width = "phone";
    await shell("/notes/Work/a.md");
    expect(screen.queryByRole("navigation", { name: "Open tabs" })).toBeNull();
  });
});
