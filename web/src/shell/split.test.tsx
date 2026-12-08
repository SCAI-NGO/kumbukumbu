// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { source as sourceOf, typeInto } from "../test/source";

const note = (path: string) => ({ name: path.split("/").at(-1)!, path, size: 10 });

/** The window's width: wide (from 1280 px), desktop (from 1024 px) or a phone's. */
let width: "wide" | "desktop" | "phone" = "wide";
const listeners = new Set<() => void>();
const resize = (to: typeof width) =>
  act(() => {
    width = to;
    for (const l of listeners) l();
  });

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
const panes = () => {
  const { left, right } = useEditor.getState().panes;
  return [left.path, right?.path ?? null];
};
const at = (router: ReturnType<typeof renderApp>) => decodeURIComponent(router.state.location.pathname + router.state.location.search);
const sidebar = () => screen.getByRole("complementary", { name: "File tree" });

async function split(url = "/notes/Work/a.md?beside=Work/b.md", extra: Parameters<typeof fakeApi>[0] = {}) {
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("two panes", () => {
  it("show side by side at 1280 px, each with its note bar, its note and its own mode", async () => {
    await split();
    expect(within(pane("left")).getByRole("heading", { name: "Note a" })).toBeInTheDocument();
    expect(within(pane("right")).getByRole("heading", { name: "Note b" })).toBeInTheDocument();
    for (const side of ["left", "right"] as const) expect(within(pane(side)).getByRole("group", { name: "This note" })).toBeInTheDocument();
    act(() => useEditor.getState().setPane("right", { path: "/Work/b.md", mode: "write" }));
    expect(await within(pane("right")).findByRole("textbox", { name: "Markdown source" })).toBeInTheDocument();
    expect(within(pane("left")).getByRole("heading", { name: "Note a" })).toBeInTheDocument();
  });

  it("show only the focused pane below 1280 px, and both again once wide", async () => {
    await split();
    await resize("desktop");
    expect(screen.queryByRole("region", { name: /^(Left|Right) pane/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Note a" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Note b" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Split view" })).not.toBeInTheDocument();

    act(() => useEditor.getState().focus("right"));
    expect(await screen.findByRole("heading", { name: "Note b" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Note a" })).not.toBeInTheDocument();

    await resize("wide");
    expect(within(pane("left")).getByRole("heading", { name: "Note a" })).toBeInTheDocument();
    expect(pane("right")).toHaveAttribute("aria-current", "true");
  });

  it("put the dock under the focused pane only, and the top bar's Read and Write act on it", async () => {
    const { u } = await split();
    expect(within(pane("left")).getByRole("navigation", { name: "Vault actions" })).toBeInTheDocument();
    expect(within(pane("right")).queryByRole("navigation", { name: "Vault actions" })).not.toBeInTheDocument();

    act(() => useEditor.getState().focus("right"));
    expect(within(pane("right")).getByRole("navigation", { name: "Vault actions" })).toBeInTheDocument();
    expect(screen.getByRole("banner")).toHaveTextContent("b");
    await u.click(screen.getByRole("button", { name: "Write" }));
    expect(await within(pane("right")).findByRole("textbox", { name: "Markdown source" })).toBeInTheDocument();
    expect(useEditor.getState().panes).toMatchObject({ left: { mode: "read" }, right: { mode: "write" } });
  });

  it("leave the other pane's Write mode alone when Read is pressed in a reading pane", async () => {
    const { u } = await split();
    act(() => useEditor.getState().setPane("left", { path: "/Work/a.md", mode: "write" }));
    await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    act(() => useEditor.getState().focus("right"));
    await u.click(screen.getByRole("button", { name: "Read" }));
    expect(useEditor.getState().panes.left.mode).toBe("write");
  });
});

describe("the focused pane", () => {
  it("is marked by its top line, aria-current and its label; the other's note bar and title are dimmed", async () => {
    await split();
    expect(pane("left")).toHaveAccessibleName("Left pane, focused");
    expect(pane("left")).toHaveAttribute("aria-current", "true");
    expect(pane("left")).toHaveClass("border-t-[3px]", "border-t-accent");
    expect(pane("right")).toHaveAccessibleName("Right pane");
    expect(pane("right")).not.toHaveAttribute("aria-current");
    expect(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b")).toHaveClass("text-dim");
    expect(within(within(pane("left")).getByRole("group", { name: "This note" })).getByText("a")).toHaveClass("text-text");
  });

  it("moves with a click on a pane's note bar, without starting Write mode", async () => {
    const { u } = await split();
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b"));
    expect(useEditor.getState()).toMatchObject({ focused: "right", currentPath: "/Work/b.md", mode: "read" });
    expect(pane("right")).toHaveAccessibleName("Right pane, focused");
  });

  it("moves with Ctrl+Alt+← and → on every platform, never with Cmd, and not over a dialog", async () => {
    const { u } = await split();
    expect(pane("left")).toHaveAttribute("aria-keyshortcuts", "Control+Alt+ArrowLeft");
    expect(pane("right")).toHaveAttribute("aria-keyshortcuts", "Control+Alt+ArrowRight");
    fireEvent.keyDown(document, { key: "ArrowRight", ctrlKey: true, altKey: true });
    expect(useEditor.getState().focused).toBe("right");
    expect(pane("right")).toHaveFocus();
    // Cmd+Option+← / → switch the browser's tabs on a Mac.
    fireEvent.keyDown(document, { key: "ArrowLeft", metaKey: true, altKey: true });
    expect(useEditor.getState().focused).toBe("right");
    fireEvent.keyDown(document, { key: "ArrowLeft", ctrlKey: true, metaKey: true, altKey: true });
    expect(useEditor.getState().focused).toBe("right");
    fireEvent.keyDown(document, { key: "ArrowLeft", ctrlKey: true, altKey: true });
    expect(useEditor.getState().focused).toBe("left");

    await u.keyboard("{Control>}p{/Control}");
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight", ctrlKey: true, altKey: true });
    expect(useEditor.getState().focused).toBe("left");
  });

  it("is the tree's current note, and the other pane's note has a quieter mark", async () => {
    await split();
    const row = async (name: string) => within(sidebar()).findByRole("button", { name: new RegExp(`^${name}`) });
    expect(await row("a")).toHaveAttribute("aria-current", "page");
    expect(await row("b")).not.toHaveAttribute("aria-current");
    expect(await row("b")).toHaveAccessibleDescription("Open in the other pane");
    act(() => useEditor.getState().focus("right"));
    expect(await row("b")).toHaveAttribute("aria-current", "page");
    expect(await row("a")).toHaveAccessibleDescription("Open in the other pane");
  });
});

describe("where a note opens", () => {
  it("is the focused pane, for the tree: the other pane unchanged, a new history entry", async () => {
    const { router, u } = await split();
    act(() => useEditor.getState().focus("right"));
    await u.click(await within(sidebar()).findByRole("button", { name: /^c/ }));
    await within(pane("right")).findByRole("heading", { name: "Note c" });
    expect(at(router)).toBe("/notes/Work/a.md?beside=Work/c.md");
    expect(router.state.historyAction).toBe("PUSH");
    expect(within(pane("left")).getByRole("heading", { name: "Note a" })).toBeInTheDocument();
  });

  it("is the focused pane for the palette, and the right one with Ctrl+Enter, which focuses it", async () => {
    const { router, u } = await split("/notes/Work/a.md");
    await u.keyboard("{Control>}p{/Control}");
    await u.type(await screen.findByRole("combobox"), "c");
    await u.hover(await screen.findByRole("option", { name: "c, Work" }));
    await u.keyboard("{Enter}");
    await waitFor(() => expect(at(router)).toBe("/notes/Work/c.md"));

    await u.keyboard("{Control>}p{/Control}");
    await u.type(await screen.findByRole("combobox"), "d");
    await u.hover(await screen.findByRole("option", { name: "d, Work" }));
    await u.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(at(router)).toBe("/notes/Work/c.md?beside=Work/d.md"));
    expect(useEditor.getState()).toMatchObject({ focused: "right", currentPath: "/Work/d.md" });
    await within(pane("right")).findByRole("heading", { name: "Note d" });
  });

  it("leaves the focus in the right pane after Ctrl+Enter from the left one, not back on the palette's opener there", async () => {
    const { router, u } = await split();
    within(pane("left")).getByRole("heading", { name: "Note a" }).focus();
    await waitFor(() => expect(useEditor.getState().focused).toBe("left"));
    await u.keyboard("{Control>}p{/Control}");
    await u.type(await screen.findByRole("combobox"), "d");
    await u.hover(await screen.findByRole("option", { name: "d, Work" }));
    await u.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/d.md"));
    await within(pane("right")).findByRole("heading", { name: "Note d" });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(useEditor.getState().focused).toBe("right");
    expect(pane("right")).toContainElement(document.activeElement as HTMLElement);
  });

  it("gives the focus to the focused pane's editor where it writes, as a dialog closes whose opener is in the other pane", async () => {
    const { u } = await split();
    act(() => useEditor.getState().setPane("right", { path: "/Work/b.md", mode: "write" }));
    const right = await within(pane("right")).findByRole("textbox", { name: "Markdown source" });
    within(pane("left")).getByRole("heading", { name: "Note a" }).focus();
    await waitFor(() => expect(useEditor.getState().focused).toBe("left"));
    await u.keyboard("{Control>}p{/Control}");
    await screen.findByRole("combobox");
    act(() => useEditor.getState().focus("right"));
    await u.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
    expect(right).toHaveFocus();
  });

  it("is the link's own pane for a link, which takes the focus", async () => {
    const { router, u } = await split();
    await u.click(await within(pane("right")).findByRole("link", { name: "next b" }));
    await within(pane("right")).findByRole("heading", { name: "Note c" });
    expect(at(router)).toBe("/notes/Work/a.md?beside=Work/c.md");
    expect(useEditor.getState()).toMatchObject({ focused: "right", currentPath: "/Work/c.md" });

    await u.click(await within(pane("left")).findByRole("link", { name: "next a" }));
    await within(pane("left")).findByRole("heading", { name: "Note b" });
    expect(at(router)).toBe("/notes/Work/b.md?beside=Work/c.md");
  });

  it("is the right pane for Ctrl+Alt+click on a link, the split started and the right pane focused", async () => {
    const { router } = await split("/notes/Work/a.md");
    const link = await screen.findByRole("link", { name: "next a" });
    fireEvent.click(link, { ctrlKey: true, altKey: true });
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/b.md"));
    expect(useEditor.getState()).toMatchObject({ focused: "right", currentPath: "/Work/b.md" });
    await within(pane("right")).findByRole("heading", { name: "Note b" });
  });

  it("is the right pane for Open beside in a tree row's menu", async () => {
    const { router, u } = await split("/notes/Work/a.md");
    await u.click(await within(sidebar()).findByRole("button", { name: "Actions for c" }));
    await u.click(await screen.findByRole("menuitem", { name: "Open beside" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/c.md"));
    expect(useEditor.getState()).toMatchObject({ focused: "right", currentPath: "/Work/c.md" });
  });
});

describe("Split view", () => {
  it("starts with the left pane in Write mode and the same note on the right, the focus in the left editor", async () => {
    const { router, u } = await split("/notes/Work/a.md");
    await u.click(screen.getByRole("button", { name: "Split view" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/a.md"));
    const source = await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await waitFor(() => expect(source).toHaveFocus());
    expect(useEditor.getState()).toMatchObject({ focused: "left", panes: { left: { path: "/Work/a.md", mode: "write" }, right: { path: "/Work/a.md", mode: "read" } } });
    expect(await within(pane("right")).findByRole("heading", { name: "Note a" })).toBeInTheDocument();
    expect(within(pane("left")).getByRole("button", { name: "Split view" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps a note that can't be written in Read mode on the left", async () => {
    signedIn({ level: "read" });
    const router = renderApp("/notes/Work/a.md");
    const u = userEvent.setup();
    await screen.findByRole("heading", { name: "Note a" });
    await u.click(await screen.findByRole("button", { name: "Split view" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/a.md"));
    expect(useEditor.getState().panes).toMatchObject({ left: { mode: "read" }, right: { path: "/Work/a.md" } });
  });

  it("is in the palette's commands", async () => {
    const { router, u } = await split("/notes/Work/a.md");
    await u.keyboard("{Control>}p{/Control}");
    await u.type(await screen.findByRole("combobox"), "Split");
    await u.click(await screen.findByRole("option", { name: /^Split view/ }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/a.md"));
  });

  it("ends with the button again or the right pane's ✕, saving a writing right pane first", async () => {
    const { router, u, puts } = await split();
    await u.click(within(pane("left")).getByRole("button", { name: "Split view" }));
    await waitFor(() => {
      expect(at(router)).toBe("/notes/Work/a.md");
      expect(screen.queryByRole("region", { name: /^(Left|Right) pane/ })).not.toBeInTheDocument();
    });

    await act(() => router.navigate("/notes/Work/a.md?beside=Work/b.md"));
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    await typeInto(u, " more", {}, sourceOf(await within(pane("right")).findByRole("textbox", { name: "Markdown source" })));
    await u.click(within(pane("right")).getByRole("button", { name: "Close this pane" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md"));
    expect(puts.at(-1)).toEqual({ path: "/Work/b.md", content: "# Note b\n\nSee [[next b]].\n more" });
  });

  it("leaves the right pane as the only one when the left pane's ✕ closes it", async () => {
    const { router, u } = await split();
    await u.click(within(pane("left")).getByRole("button", { name: "Close this pane" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/b.md"));
    expect(panes()).toEqual(["/Work/b.md", null]);
    // The heading found may be the closing pane's, on its way out: asked again until it is the one that stays.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Note b" })).toBeInTheDocument(), { timeout: 5000 });
  });

  it("then opens a note picked in the tree in the right pane, in Read mode, while the left keeps Write mode", async () => {
    const { router, u } = await split("/notes/Work/a.md");
    await u.click(screen.getByRole("button", { name: "Split view" }));
    const source = await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, " typed", {}, sourceOf(source));
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("a"));
    await u.click(await within(sidebar()).findByRole("button", { name: /^c/ }));
    await within(pane("right")).findByRole("heading", { name: "Note c" });
    expect(at(router)).toBe("/notes/Work/a.md?beside=Work/c.md");
    expect(sourceOf(within(pane("left")).getByRole("textbox", { name: "Markdown source" })).value).toBe("# Note a\n\nSee [[next a]].\n typed");
    expect(useEditor.getState().panes).toMatchObject({ left: { mode: "write" }, right: { path: "/Work/c.md", mode: "read" } });
  });
});

describe("Swap panes", () => {
  const swap = () => within(pane("left")).getByRole("button", { name: "Swap panes" });
  const scroller = (side: "left" | "right") => within(pane(side)).getByRole("article").parentElement!;

  it("is in the left pane's note bar only while the split is shown", async () => {
    const { u } = await split("/notes/Work/a.md");
    expect(screen.queryByRole("button", { name: "Swap panes" })).not.toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Split view" }));
    expect(await within(pane("left")).findByRole("button", { name: "Swap panes" })).toBeInTheDocument();
    expect(within(pane("right")).queryByRole("button", { name: "Swap panes" })).not.toBeInTheDocument();
    await resize("desktop");
    expect(screen.queryByRole("button", { name: "Swap panes" })).not.toBeInTheDocument();
  });

  it("swaps the notes, the focus going with its note, as a new history entry that Back takes back", async () => {
    const { router, u } = await split();
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b"));
    await u.click(swap());
    await waitFor(() => expect(at(router)).toBe("/notes/Work/b.md?beside=Work/a.md"));
    expect(panes()).toEqual(["/Work/b.md", "/Work/a.md"]);
    expect(useEditor.getState()).toMatchObject({ focused: "left", currentPath: "/Work/b.md" });
    expect(await within(pane("left")).findByRole("heading", { name: "Note b" })).toBeInTheDocument();
    expect(await within(pane("right")).findByRole("heading", { name: "Note a" })).toBeInTheDocument();

    await act(() => router.navigate(-1));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/b.md"));
    await waitFor(() => expect(panes()).toEqual(["/Work/a.md", "/Work/b.md"]));
  });

  it("keeps each note's place in the text, read or written", async () => {
    const { u } = await split();
    scroller("left").scrollTop = 300;
    scroller("right").scrollTop = 120;
    await u.click(swap());
    await within(pane("left")).findByRole("heading", { name: "Note b" });
    await within(pane("right")).findByRole("heading", { name: "Note a" });
    expect(scroller("left").scrollTop).toBe(120);
    expect(scroller("right").scrollTop).toBe(300);
  });

  it("keeps Write mode with its note, saving the text first, and the focus in its editor", async () => {
    // The server answers what was saved, as the editor reads the note again after its save.
    const saved = new Map<string, string>();
    const { router, u, puts } = await split(undefined, {
      "GET /api/notes/*": (r) => {
        const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
        const name = path.slice(6, -3);
        const content = saved.get(path) ?? `# Note ${name}\n\nSee [[next ${name}]].\n`;
        return json(200, { path, content, version: saved.has(path) ? "v2" : "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" });
      },
      "PUT /api/notes/*": async (r) => {
        const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
        const { content } = (await r.json()) as { content: string };
        saved.set(path, content);
        puts.push({ path, content });
        return json(200, { path, content, version: "v2", lastWriter: "ada", lastWriteAt: "2026-10-25T09:01:00Z", current: true });
      },
    });
    await u.click(screen.getByRole("button", { name: "Write" }));
    const source = await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, " kept", {}, sourceOf(source));
    source.closest(".cm-scroller")!.scrollTop = 240;
    await u.click(swap());
    await waitFor(() => expect(at(router)).toBe("/notes/Work/b.md?beside=Work/a.md"));
    expect(puts.at(-1)).toEqual({ path: "/Work/a.md", content: "# Note a\n\nSee [[next a]].\n kept" });
    const moved = await within(pane("right")).findByRole("textbox", { name: "Markdown source" });
    expect(sourceOf(moved).value).toBe("# Note a\n\nSee [[next a]].\n kept");
    expect(moved.closest(".cm-scroller")!.scrollTop).toBe(240);
    expect(useEditor.getState()).toMatchObject({ focused: "right", panes: { left: { path: "/Work/b.md", mode: "read" }, right: { path: "/Work/a.md", mode: "write" } } });
    await waitFor(() => expect(moved).toHaveFocus());
  });

  it("swaps nothing while the writing pane's save fails", async () => {
    const { router, u } = await split(undefined, { "PUT /api/notes/*": () => json(500, { title: "boom" }) });
    await u.click(screen.getByRole("button", { name: "Write" }));
    await typeInto(u, " lost?", {}, sourceOf(await within(pane("left")).findByRole("textbox", { name: "Markdown source" })));
    await u.click(swap());
    await new Promise((r) => setTimeout(r, 50));
    expect(at(router)).toBe("/notes/Work/a.md?beside=Work/b.md");
    expect(panes()).toEqual(["/Work/a.md", "/Work/b.md"]);
    expect(sourceOf(within(pane("left")).getByRole("textbox", { name: "Markdown source" })).value).toBe("# Note a\n\nSee [[next a]].\n lost?");
  });
});

describe("the writing pane's text", () => {
  it("is saved before another note opens in the right pane while it writes", async () => {
    const { router, u, puts } = await split();
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    await typeInto(u, " kept", {}, sourceOf(await within(pane("right")).findByRole("textbox", { name: "Markdown source" })));
    await u.click(await within(sidebar()).findByRole("button", { name: /^d/ }));
    await within(pane("right")).findByRole("heading", { name: "Note d" });
    expect(at(router)).toBe("/notes/Work/a.md?beside=Work/d.md");
    expect(puts).toEqual([{ path: "/Work/b.md", content: "# Note b\n\nSee [[next b]].\n kept" }]);
  });

  it("is held in the writing pane, not the focused one, while a navigation waits for its save", async () => {
    const { router, u, puts } = await split();
    act(() => useEditor.getState().setPane("right", { path: "/Work/b.md", mode: "write" }));
    await typeInto(u, " held", {}, sourceOf(await within(pane("right")).findByRole("textbox", { name: "Markdown source" })));
    // The left pane focused, the right one's note changes by the URL (back, a link elsewhere).
    act(() => useEditor.getState().focus("left"));
    await act(() => router.navigate("/notes/Work/a.md?beside=Work/c.md"));
    await within(pane("right")).findByRole("heading", { name: "Note c" });
    expect(puts).toEqual([{ path: "/Work/b.md", content: "# Note b\n\nSee [[next b]].\n held" }]);
    expect(useEditor.getState()).toMatchObject({ focused: "left", currentPath: "/Work/a.md", mode: "read", panes: { right: { path: "/Work/c.md", mode: "read" } } });
  });
});

describe("the URL after a change to a pane's note", () => {
  it("keeps the split when the right pane's note is moved", async () => {
    const { router, u } = await split("/notes/Work/a.md?beside=Work/b.md", {
      "POST /api/move": () => json(200, { message: "moved /Work/b.md to /Work/e.md; no links needed rewriting", path: "/Work/e.md", version: "v2" }),
    });
    await u.click(within(pane("right")).getByRole("button", { name: "Rename or move" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename or move b" });
    await u.clear(within(dialog).getByLabelText("Name"));
    await u.type(within(dialog).getByLabelText("Name"), "e");
    await u.click(within(dialog).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/e.md"));
    expect(router.state.historyAction).toBe("REPLACE");
    expect(panes()).toEqual(["/Work/a.md", "/Work/e.md"]);
  });

  it("keeps the split when a note in either pane is named from its heading", async () => {
    const { router } = await split();
    act(() => useEditor.getState().follow?.("/Work/b.md", "/Work/Plan.md"));
    expect(at(router)).toBe("/notes/Work/a.md?beside=Work/Plan.md");
    act(() => useEditor.getState().follow?.("/Work/a.md", "/Work/Goals.md"));
    expect(at(router)).toBe("/notes/Work/Goals.md?beside=Work/Plan.md");
    act(() => useEditor.getState().follow?.("/Work/c.md", "/Work/Other.md"));
    expect(at(router)).toBe("/notes/Work/Goals.md?beside=Work/Plan.md");
  });

  it("leaves the other pane as the only one when a pane's note is deleted", async () => {
    const { router, u } = await split("/notes/Work/a.md?beside=Work/b.md", { "DELETE /api/notes/Work/b.md": () => new Response(null, { status: 204 }) });
    await u.click(within(pane("right")).getByRole("button", { name: "Move to trash" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md"));
    expect(panes()).toEqual(["/Work/a.md", null]);
  });
});

describe("the writing editor, unsaved text and all", () => {
  const source = () => screen.getByRole("textbox", { name: "Markdown source" });
  const typed = (name: string, text: string) => `# Note ${name}\n\nSee [[next ${name}]].\n${text}`;

  it("stays the same element when Split view starts while the left pane writes", async () => {
    const { router, u } = await split("/notes/Work/a.md");
    await u.click(screen.getByRole("button", { name: "Write" }));
    const before = await screen.findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, " y", {}, sourceOf(before));
    await u.click(screen.getByRole("button", { name: "Split view" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/a.md"));
    await within(pane("right")).findByRole("heading", { name: "Note a" });
    expect(within(pane("left")).getByRole("textbox", { name: "Markdown source" })).toBe(before);
    expect(sourceOf(before).value).toBe(typed("a", " y"));
  });

  it("stays the same element when the right pane's ✕ or the button ends the split while the left pane writes", async () => {
    const { router, u } = await split();
    await u.click(within(within(pane("left")).getByRole("group", { name: "This note" })).getByText("a"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    const before = await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, " x", {}, sourceOf(before));
    await u.click(within(pane("right")).getByRole("button", { name: "Close this pane" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md"));
    // The router's state moves at once, the shell renders the navigation later: Split view clicked before that render
    // still sees the split and closes it again. A person clicks what the screen shows, so the test waits for it too.
    await waitFor(() => expect(screen.getByRole("button", { name: "Split view" })).toHaveAttribute("aria-pressed", "false"));
    expect(source()).toBe(before);
    expect(sourceOf(before).value).toBe(typed("a", " x"));

    await u.click(screen.getByRole("button", { name: "Split view" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/a.md"));
    await waitFor(() => expect(within(pane("left")).getByRole("button", { name: "Split view" })).toHaveAttribute("aria-pressed", "true"));
    await typeInto(u, "z", {}, sourceOf(before));
    await u.click(within(pane("left")).getByRole("button", { name: "Split view" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md"));
    expect(source()).toBe(before);
    expect(sourceOf(before).value).toBe(typed("a", " xz"));
  });

  it("stays the same element as the window narrows below 1280 px and widens again, in either pane", async () => {
    const { u } = await split();
    await u.click(within(within(pane("left")).getByRole("group", { name: "This note" })).getByText("a"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    const left = await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, " l", {}, sourceOf(left));
    await resize("desktop");
    expect(source()).toBe(left);
    await resize("wide");
    expect(source()).toBe(left);
    expect(sourceOf(left).value).toBe(typed("a", " l"));
  });

  it("stays the same element as the window narrows while the right pane writes, focused or not", async () => {
    const { u } = await split(undefined, { "PUT /api/notes/*": () => json(500, { title: "boom" }) });
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    const right = await within(pane("right")).findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, " r", {}, sourceOf(right));
    await resize("desktop");
    expect(source()).toBe(right);
    await resize("wide");
    expect(within(pane("right")).getByRole("textbox", { name: "Markdown source" })).toBe(right);

    // The left pane focused, the right one still writing: narrowed, it is out of sight but keeps its text.
    await u.click(within(within(pane("left")).getByRole("group", { name: "This note" })).getByText("a"));
    await resize("desktop");
    expect(screen.getByRole("heading", { name: "Note a" })).toBeInTheDocument();
    expect(right).toBeInTheDocument();
    await resize("wide");
    expect(within(pane("right")).getByRole("textbox", { name: "Markdown source" })).toBe(right);
    expect(sourceOf(right).value).toBe(typed("b", " r"));
  });
});

describe("a note opened from a window into the writing pane", () => {
  it("waits for the writing pane's save, and stays on the window with the text kept when it fails", async () => {
    const { router, u } = await split(undefined, { "PUT /api/notes/*": () => json(500, { title: "boom" }), "GET /api/recent": () => json(200, { items: [], vaults: [], more: false }) });
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    const right = await within(pane("right")).findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, " w", {}, sourceOf(right));
    await act(() => router.navigate("/recent"));

    // A link in the window (Recent), then an opener that moves the store first (the palette, What's on).
    await act(() => router.navigate("/notes/Work/a.md?beside=Work/c.md"));
    await act(async () => {
      useEditor.getState().openIn("right", "/Work/d.md");
      await router.navigate("/notes/Work/a.md?beside=Work/d.md");
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(at(router)).toBe("/recent");
    expect(screen.getByRole("textbox", { name: "Markdown source", hidden: true })).toBe(right);
    expect(sourceOf(right).value).toBe("# Note b\n\nSee [[next b]].\n w");
    expect(useEditor.getState().panes).toMatchObject({ left: { path: "/Work/a.md", mode: "read" }, right: { path: "/Work/b.md", mode: "write" } });
  });
});

describe("deleting the left pane's note while the right pane writes", () => {
  it("saves the right pane's text first, as Done does, before the right pane takes the left's place", async () => {
    const deleted: string[] = [];
    const { router, u, puts } = await split(undefined, {
      "DELETE /api/notes/Work/a.md": () => {
        deleted.push("/Work/a.md");
        return new Response(null, { status: 204 });
      },
    });
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    await typeInto(u, " d", {}, sourceOf(await within(pane("right")).findByRole("textbox", { name: "Markdown source" })));
    await u.click(within(pane("left")).getByRole("button", { name: "Move to trash" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/b.md"));
    expect(puts).toEqual([{ path: "/Work/b.md", content: "# Note b\n\nSee [[next b]].\n d" }]);
    expect(deleted).toEqual(["/Work/a.md"]);
    expect(useEditor.getState().panes).toEqual({ left: { path: "/Work/b.md", mode: "read" }, right: null });
    await waitFor(() => expect(screen.getByRole("heading", { name: "Note b" })).toBeInTheDocument(), { timeout: 5000 });
  });

  it("deletes nothing when that save fails: the right pane keeps writing, its text and its editor", async () => {
    const deleted: string[] = [];
    const { router, u } = await split(undefined, {
      "PUT /api/notes/*": () => json(500, { title: "boom" }),
      "DELETE /api/notes/Work/a.md": () => {
        deleted.push("/Work/a.md");
        return new Response(null, { status: 204 });
      },
    });
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    const right = await within(pane("right")).findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, " d", {}, sourceOf(right));
    await u.click(within(pane("left")).getByRole("button", { name: "Move to trash" }));
    expect(await screen.findByText("The other pane's text couldn't be saved, so “a” wasn't moved to trash.")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 300));
    expect(deleted).toEqual([]);
    expect(at(router)).toBe("/notes/Work/a.md?beside=Work/b.md");
    expect(useEditor.getState().panes).toEqual({ left: { path: "/Work/a.md", mode: "read" }, right: { path: "/Work/b.md", mode: "write" } });
    expect(within(pane("right")).getByRole("textbox", { name: "Markdown source" })).toBe(right);
    expect(sourceOf(right).value).toBe("# Note b\n\nSee [[next b]].\n d");
  });
});

describe("a pane closed under the writing one", () => {
  it("is held by the editor's guard until its text is saved, then closes as the URL says", async () => {
    const { router, u, puts } = await split();
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    await typeInto(u, " g", {}, sourceOf(await within(pane("right")).findByRole("textbox", { name: "Markdown source" })));
    // The left pane's note deleted elsewhere (another device), the URL following.
    await act(async () => {
      useEditor.getState().forgetNote("/Work/a.md");
      await router.navigate("/notes/Work/b.md", { replace: true });
    });
    await waitFor(() => expect(at(router)).toBe("/notes/Work/b.md"));
    expect(puts).toEqual([{ path: "/Work/b.md", content: "# Note b\n\nSee [[next b]].\n g" }]);
    expect(useEditor.getState().panes.right).toBeNull();
  });

  it("leaves the other pane's note in Read mode while that save fails, the text kept in its editor", async () => {
    const { router, u } = await split(undefined, { "PUT /api/notes/*": () => json(500, { title: "boom" }) });
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("b"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    const right = await within(pane("right")).findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, " g", {}, sourceOf(right));
    await act(async () => {
      useEditor.getState().forgetNote("/Work/a.md");
      await router.navigate("/notes/Work/b.md", { replace: true });
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(at(router)).toBe("/notes/Work/a.md?beside=Work/b.md");
    expect(screen.getAllByRole("textbox", { name: "Markdown source" })).toEqual([right]);
    expect(sourceOf(right).value).toBe("# Note b\n\nSee [[next b]].\n g");
  });
});

describe("the pane reached from the keyboard", () => {
  it("is focused once the focus is in it: a link opened with Enter leads to its heading, and the tree opens there next", async () => {
    const scrolled: Element[] = [];
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    try {
      const { router, u } = await split(undefined, {
        "GET /api/notes/Work/b.md": () => json(200, { path: "/Work/b.md", content: "# Note b\n\nSee [[c#Part]].\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
        "GET /api/links/Work/b.md": () => json(200, [{ line: 3, raw: "[[c#Part]]", target: "c", kind: "note", path: "/Work/c.md", candidates: [] }]),
        "GET /api/notes/Work/c.md": () => json(200, { path: "/Work/c.md", content: "# Note c\n\nIntro.\n\n## Part\n\nThe part.\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
      });
      const link = await within(pane("right")).findByRole("link", { name: /^c/ });
      for (let i = 0; i < 60 && document.activeElement !== link; i++) await u.tab();
      expect(link).toHaveFocus();
      expect(useEditor.getState().focused).toBe("right");
      await u.keyboard("{Enter}");
      const part = await within(pane("right")).findByRole("heading", { name: "Part" });
      expect(at(router)).toBe("/notes/Work/a.md?beside=Work/c.md");
      await waitFor(() => expect(scrolled.some((e) => e === part || e.contains(part) || part.contains(e))).toBe(true));

      await u.click(await within(sidebar()).findByRole("button", { name: /^d/ }));
      await within(pane("right")).findByRole("heading", { name: "Note d" });
      expect(at(router)).toBe("/notes/Work/a.md?beside=Work/d.md");
      expect(within(pane("left")).getByRole("heading", { name: "Note a" })).toBeInTheDocument();
    } finally {
      Element.prototype.scrollIntoView = scrollIntoView;
    }
  });
});

describe("a vault going from under a pane", () => {
  const twoVaults = (home: Record<string, unknown>, leave: () => void) => {
    let vaults = [{ name: "Work", notes: 4, embeddings: "internal" }, { name: "Home", notes: 1, embeddings: "internal", ...home }];
    return {
      "GET /api/vaults": () => json(200, vaults),
      "GET /api/keys": () => json(200, []),
      "GET /api/vaults/Home/tree": () => json(200, { damaged: 0, root: { name: "Home", path: "/Home", folders: [], notes: [note("/Home/c.md")] } }),
      "POST /api/vaults/Home/delete": () => {
        vaults = vaults.filter((v) => v.name !== "Home");
        leave();
        return new Response(null, { status: 204 });
      },
      "POST /api/memberships/m1/leave": () => {
        vaults = vaults.filter((v) => v.name !== "Home");
        leave();
        return new Response(null, { status: 204 });
      },
    } satisfies Parameters<typeof fakeApi>[0];
  };

  it("closes the right pane when its vault is deleted, the left one the only pane", async () => {
    const gone: string[] = [];
    const { router, u } = await split("/notes/Work/a.md?beside=Home/c.md", twoVaults({}, () => gone.push("Home")));
    await u.click(within(within(pane("right")).getByRole("group", { name: "This note" })).getByText("c"));
    await u.click(await within(sidebar()).findByRole("button", { name: "Actions for Home" }));
    await u.click(screen.getByRole("menuitem", { name: "Delete vault…" }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete Home forever?" });
    await u.type(within(dialog).getByLabelText("Type Home to confirm"), "Home");
    await u.type(within(dialog).getByLabelText("Your password"), "my password, long");
    await u.click(within(dialog).getByRole("button", { name: "Delete Home" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md"));
    expect(gone).toEqual(["Home"]);
    expect(panes()).toEqual(["/Work/a.md", null]);
    expect(within(await screen.findByRole("main")).getByRole("heading", { name: "Note a" })).toBeInTheDocument();
  });

  it("leaves the right pane as the only one when the left one's vault is left", async () => {
    const { router, u } = await split("/notes/Home/c.md?beside=Work/b.md", twoVaults({ owner: '"Alice"', shared: true, level: "write", canWrite: true, membership: "m1" }, () => {}));
    const seen: string[] = [];
    router.subscribe((s) => seen.push(s.location.pathname));
    await u.click(await within(sidebar()).findByRole("button", { name: "Actions for Home" }));
    await u.click(screen.getByRole("menuitem", { name: "Leave this vault…" }));
    await u.click(within(screen.getByRole("alertdialog", { name: "Leave Home?" })).getByRole("button", { name: "Leave vault" }));
    await waitFor(() => expect(at(router)).toBe("/notes/Work/b.md"));
    expect(panes()).toEqual(["/Work/b.md", null]);
    // Straight there, not by the vaults.
    expect(seen).not.toContain("/");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Note b" })).toBeInTheDocument(), { timeout: 5000 });
  });
});

describe("write follows the click", () => {
  const source = (side: "left" | "right") => within(pane(side)).queryByRole("textbox", { name: "Markdown source" });
  /** The text node of the pane's "See " (`See [[next x]].` on line 3), which the click lands on, 2 characters in. */
  const see = (side: "left" | "right" | null) => {
    // Without a side, the first pane's: the one shown alone.
    const [p] = (side ? within(pane(side)) : screen).getAllByText((_, e) => e?.tagName === "P" && e.textContent!.startsWith("See "));
    vi.stubGlobal("document", Object.assign(document, { caretPositionFromPoint: () => ({ offsetNode: p.firstChild!, offset: 2 }) }));
    return p;
  };
  /** A click on `target`, the pointer moved by `moved` px between down and up; `detail` counts it in a double click. */
  const click = (target: Element, moved = 0, detail = 1) => {
    // As a browser has it: the pointer down first, which focuses the pane.
    fireEvent.pointerDown(target, { clientX: 40, clientY: 200, detail });
    fireEvent.mouseDown(target, { clientX: 40, clientY: 200, detail });
    fireEvent.click(target, { clientX: 40 + moved, clientY: 200, detail });
  };
  /** Longer than a double click waits for its second click. */
  const pause = () => act(() => new Promise((r) => setTimeout(r, 400)));
  // `# Note x\n\n` is ten characters: the caret two into "See".
  const SEE = 12;

  afterEach(() => {
    delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
  });

  it("starts Write mode in the reading pane, the caret where the click was", async () => {
    await split();
    click(see("right"));
    await waitFor(() => expect(source("right")).toBeInTheDocument());
    expect(sourceOf(source("right")!).selectionStart).toBe(SEE);
    expect(sourceOf(source("right")!).selectionEnd).toBe(SEE);
    expect(useEditor.getState()).toMatchObject({ focused: "right", panes: { left: { mode: "read" }, right: { mode: "write" } }, writeAt: null });
  });

  it("saves the writing pane first, which then reads; a failed save switches nothing and keeps its text", async () => {
    let fail = true;
    const saved: string[] = [];
    const { u } = await split(undefined, {
      "PUT /api/notes/*": async (r) => {
        if (fail) return json(500, { title: "boom" });
        const { content } = (await r.json()) as { content: string };
        // With the right pane's mode as the save goes: it starts writing only after.
        saved.push(`${content} | right ${useEditor.getState().panes.right?.mode}`);
        return json(200, { path: "/Work/a.md", content, version: "v2", lastWriter: "ada", lastWriteAt: "2026-10-25T09:01:00Z", current: true });
      },
    });
    await u.click(within(within(pane("left")).getByRole("group", { name: "This note" })).getByText("a"));
    await u.click(screen.getByRole("button", { name: "Write" }));
    const left = await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, " kept", {}, sourceOf(left));
    click(see("right"));
    await pause();
    expect(source("left")).toBe(left);
    expect(sourceOf(left).value).toBe("# Note a\n\nSee [[next a]].\n kept");
    expect(source("right")).toBeNull();
    expect(useEditor.getState().writeAt).toBeNull();

    fail = false;
    click(see("right"));
    await waitFor(() => expect(saved).toEqual(["# Note a\n\nSee [[next a]].\n kept | right read"]));
    await waitFor(() => expect(source("right")).toBeInTheDocument());
    expect(source("left")).toBeNull();
    expect(saved).toHaveLength(1);
  });

  it("switches nothing for a drag, nor with text selected", async () => {
    await split();
    click(see("right"), 30);
    await pause();
    expect(source("right")).toBeNull();
    const p = see("right");
    window.getSelection()!.setBaseAndExtent(p.firstChild!, 0, p.firstChild!, 3);
    click(p);
    window.getSelection()!.removeAllRanges();
    await pause();
    expect(source("right")).toBeNull();
    expect(useEditor.getState().panes).toMatchObject({ left: { mode: "read" }, right: { mode: "read" } });
  });

  it("waits out a double click's time first: a single click starts Write mode after it, the caret where it was", async () => {
    await split();
    click(see("right"));
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(source("right")).toBeNull();
    await waitFor(() => expect(source("right")).toBeInTheDocument());
    expect(sourceOf(source("right")!).selectionStart).toBe(SEE);
  });

  it("starts Write mode 200 ms after a plain click, not before", async () => {
    await split();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      click(see("right"));
      await act(() => vi.advanceTimersByTimeAsync(199));
      expect(useEditor.getState().panes.right!.mode).toBe("read");
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(useEditor.getState().panes.right!.mode).toBe("write");
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts Write mode at a double click, the caret where it was", async () => {
    await split();
    const p = see("right");
    for (let n = 1; n <= 2; n++) click(p, 0, n);
    fireEvent.dblClick(p, { clientX: 40, clientY: 200, detail: 2 });
    await pause();
    await waitFor(() => expect(source("right")).not.toBeNull());
    expect(sourceOf(source("right")!).selectionStart).toBe(SEE);
  });

  // Triple click for the paragraph, the common way to copy one: its third press calls the double click's Write off.
  it("switches nothing for a triple click, which selects", async () => {
    await split();
    const p = see("right");
    click(p, 0, 1);
    click(p, 0, 2);
    fireEvent.dblClick(p, { clientX: 40, clientY: 200, detail: 2 });
    click(p, 0, 3);
    await pause();
    expect(source("right")).toBeNull();
    // Focused by the pointer down, but reading.
    expect(useEditor.getState()).toMatchObject({ focused: "right", panes: { left: { mode: "read" }, right: { mode: "read" } }, writeAt: null });
  });

  it("switches nothing where the other pane is pressed while it waits: that pane keeps the focus", async () => {
    await split();
    click(see("right"));
    const rename = within(pane("left")).getByRole("button", { name: "Rename or move" });
    fireEvent.pointerDown(rename);
    fireEvent.mouseDown(rename);
    fireEvent.click(rename);
    await pause();
    expect(source("right")).toBeNull();
    expect(useEditor.getState()).toMatchObject({ focused: "left", panes: { left: { mode: "read" }, right: { mode: "read" } }, writeAt: null });
  });

  it("leaves where another pane's click was to that pane's editor", async () => {
    await split();
    act(() => useEditor.getState().setWriteAt({ path: "/Work/b.md", offset: SEE, y: 200, side: "left" }));
    act(() => useEditor.getState().focus("right"));
    act(() => void useEditor.getState().setMode("write"));
    expect(sourceOf(await within(pane("right")).findByRole("textbox", { name: "Markdown source" })).selectionStart).not.toBe(SEE);
    expect(useEditor.getState().writeAt).toMatchObject({ side: "left" });
  });

  it("switches nothing where text is selected while it waits", async () => {
    await split();
    const p = see("right");
    click(p);
    window.getSelection()!.setBaseAndExtent(p.firstChild!, 0, p.firstChild!, 3);
    await pause();
    window.getSelection()!.removeAllRanges();
    expect(source("right")).toBeNull();
  });

  it("leaves a link its own click", async () => {
    const { router } = await split();
    see("right");
    const link = within(pane("right")).getByRole("link", { name: "next b" });
    fireEvent.mouseDown(link, { clientX: 40, clientY: 200 });
    fireEvent.click(link, { clientX: 40, clientY: 200 });
    await waitFor(() => expect(at(router)).toBe("/notes/Work/a.md?beside=Work/c.md"));
    expect(source("right")).toBeNull();
  });

  it("starts nothing in a single pane, nor below 1280 px", async () => {
    await split("/notes/Work/a.md");
    click(see(null));
    await pause();
    expect(screen.queryByRole("textbox", { name: "Markdown source" })).toBeNull();
    cleanup();
    useEditor.getState().reset();

    await split();
    await resize("desktop");
    click(see(null));
    await pause();
    expect(screen.queryByRole("textbox", { name: "Markdown source" })).toBeNull();
  });
});

describe("the live preview", () => {
  it("is the pane beside the editor on its note: marked by the glasses, showing the text as it is typed", async () => {
    const { u } = await split("/notes/Work/a.md");
    await u.click(screen.getByRole("button", { name: "Split view" }));
    const left = await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    expect(await within(pane("right")).findByRole("img", { name: "Live preview of a" })).toBeInTheDocument();
    expect(within(pane("left")).queryByRole("img", { name: /^Live preview/ })).toBeNull();
    await typeInto(u, "\n\nFresh words", {}, sourceOf(left));
    expect(await within(pane("right")).findByText("Fresh words")).toBeInTheDocument();
  });

  it("swaps the roles on a click into its text: the caret where clicked, the other pane the preview", async () => {
    // The server as it is: the note read again after its save is the text saved.
    const saved = new Map<string, string>();
    const { u } = await split("/notes/Work/a.md", {
      "GET /api/notes/*": (r) => {
        const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
        const content = saved.get(path) ?? `# Note ${path.slice(6, -3)}\n\nSee [[next ${path.slice(6, -3)}]].\n`;
        return json(200, { path, content, version: saved.has(path) ? "v2" : "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" });
      },
      "PUT /api/notes/*": async (r) => {
        const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
        const content = ((await r.json()) as { content: string }).content;
        saved.set(path, content);
        return json(200, { path, content, version: "v2", lastWriter: "ada", lastWriteAt: "2026-10-25T09:01:00Z", current: true });
      },
    });
    await u.click(screen.getByRole("button", { name: "Split view" }));
    const left = await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await typeInto(u, "\n\nFresh words", {}, sourceOf(left));
    const fresh = await within(pane("right")).findByText("Fresh words");
    vi.stubGlobal("document", Object.assign(document, { caretPositionFromPoint: () => ({ offsetNode: fresh.firstChild!, offset: 6 }) }));
    fireEvent.pointerDown(fresh, { clientX: 40, clientY: 200 });
    fireEvent.mouseDown(fresh, { clientX: 40, clientY: 200 });
    fireEvent.click(fresh, { clientX: 40, clientY: 200 });
    await act(() => new Promise((r) => setTimeout(r, 300)));
    const right = await within(pane("right")).findByRole("textbox", { name: "Markdown source" });
    const text = "# Note a\n\nSee [[next a]].\n\n\nFresh words";
    expect(sourceOf(right).value).toBe(text);
    expect(sourceOf(right).selectionStart).toBe(text.indexOf("words"));
    expect(await within(pane("left")).findByRole("img", { name: "Live preview of a" })).toBeInTheDocument();
    expect(await within(pane("left")).findByText("Fresh words")).toBeInTheDocument();
    // Taken by the editor that opened at the click: nothing left for a later one.
    expect(useEditor.getState().writeAt).toBeNull();
    delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
  });

  const entry = { "GET /api/vaults/Work/calendar/entry": () => json(200, { entry: null, couldntRead: null, canWrite: true }) };

  it("offers no write of the note in the dock's ⋯: its text is the editor's", async () => {
    const { u } = await split("/notes/Work/a.md", entry);
    await u.click(screen.getByRole("button", { name: "Note actions" }));
    // In a reading pane of its own.
    expect(await within(screen.getByRole("menu")).findByRole("group", { name: "Flag" })).toBeInTheDocument();
    await u.keyboard("{Escape}");
    await u.click(screen.getByRole("button", { name: "Split view" }));
    await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await within(pane("right")).findByRole("img", { name: "Live preview of a" });
    act(() => useEditor.getState().focus("right"));
    await u.click(within(pane("right")).getByRole("button", { name: "Note actions" }));
    const labels = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels).toContain("Find in note");
    expect(labels).toContain("Duplicate");
    for (const write of ["Add property…", "Add to calendar…", "History"]) expect(labels).not.toContain(write);
    expect(within(screen.getByRole("menu")).queryByRole("group", { name: "Flag" })).not.toBeInTheDocument();
  });

  it("writes nothing from the preview, not even with Add property asked for", async () => {
    const { u, puts } = await split("/notes/Work/a.md", entry);
    await u.click(screen.getByRole("button", { name: "Split view" }));
    await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await within(pane("right")).findByRole("img", { name: "Live preview of a" });
    act(() => useEditor.getState().focus("right"));
    act(() => useEditor.getState().setNoteTool("addProperty"));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByRole("dialog", { name: /property/i })).toBeNull();
    expect(puts).toEqual([]);
  });

  it("offers no Move to properties: the block is moved in the editor", async () => {
    const { u } = await split("/notes/Work/a.md", {
      ...entry,
      "GET /api/notes/*": (r) => {
        const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
        return json(200, { path, content: "# Note a\n---\naliases: [kumbu]\n---\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" });
      },
    });
    expect(await screen.findByRole("button", { name: "Move to properties" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Split view" }));
    await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await within(pane("right")).findByRole("img", { name: "Live preview of a" });
    expect(await within(pane("right")).findByText("Properties go at the very top of a note.")).toBeInTheDocument();
    expect(within(pane("right")).queryByRole("button", { name: "Move to properties" })).toBeNull();
  });

  it("hints from the text it shows: lines typed above the block", async () => {
    const { u } = await split("/notes/Work/a.md", {
      ...entry,
      "GET /api/notes/*": (r) => {
        const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
        return json(200, { path, content: "# Note a\n---\naliases: [kumbu]\n---\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" });
      },
    });
    await u.click(screen.getByRole("button", { name: "Split view" }));
    const left = await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    await within(pane("right")).findByText("Properties go at the very top of a note.");
    await typeInto(u, "Intro\n\n", { at: 0 }, sourceOf(left));
    expect(await within(pane("right")).findByText("Intro")).toBeInTheDocument();
    expect(within(pane("right")).getByText("Properties go at the very top of a note.")).toBeInTheDocument();
  });

  it("ticks no task: the box is the editor's to tick", async () => {
    signedIn({
      extra: {
        "GET /api/notes/*": (r) => {
          const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
          return json(200, { path, content: "# Tasks\n\n- [ ] one\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" });
        },
      },
    });
    renderApp("/notes/Work/a.md");
    const u = userEvent.setup();
    await screen.findByRole("heading", { name: "Tasks" });
    await u.click(screen.getByRole("button", { name: "Split view" }));
    await within(pane("left")).findByRole("textbox", { name: "Markdown source" });
    expect(await within(pane("right")).findByRole("checkbox", { name: "one" })).toBeDisabled();
  });
});
