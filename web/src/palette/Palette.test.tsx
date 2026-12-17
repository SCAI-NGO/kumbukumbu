// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Favourite, FavouriteInput } from "../api/favourites";
import { hideAgain } from "../discreet/hideAgain";
import { useDiscreet } from "../discreet/state";
import { startOver } from "../shell/lastNote";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, navigateAway, noContent, renderApp, user } from "../test/app";
import { useWindows } from "../windows/store";
import { afterWindow } from "./Palette";

beforeEach(() => {
  window.innerWidth = 390;
  localStorage.clear();
  startOver();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
  useDiscreet.getState().reset();
});

const note = (path: string) => ({ name: path.split("/").at(-1)!, path, size: 10, kind: "note", mediaType: "text/markdown" });
const tree = (name: string, notes: string[]) => json(200, { damaged: 0, root: { name, path: `/${name}`, folders: [], notes: notes.map((n) => note(`/${name}/${n}`)) } });
const vault = (name: string, discreet = false) => ({ name, notes: 2, embeddings: "internal", discreet });

/** Work, and while `shown` the discreet Tagebuch; the favourites are kept as the server would, and written back as they are put. */
function signedInApi({
  shown = false,
  favourites = [] as (FavouriteInput & { added?: string })[],
  workTree = () => tree("Work", ["inbox.md", "plan.md"]) as Response | Promise<Response>,
  homeTree = null as (() => Response) | null,
  publish = false,
} = {}) {
  const at = { shown };
  let held: Favourite[] = favourites.map((f) => ({ added: "2026-11-01T09:00:00Z", ...f }));
  const puts: FavouriteInput[][] = [];
  const answer = { put: null as Response | null };
  const fetch = fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, discreet: { revealed: at.shown, until: null }, publishEnabled: publish }),
    "GET /api/vaults": () => json(200, [vault("Work"), ...(homeTree ? [vault("Home")] : []), ...(at.shown ? [vault("Tagebuch", true)] : [])]),
    ...(homeTree ? { "GET /api/vaults/Home/tree": homeTree } : {}),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => workTree(),
    "GET /api/vaults/Tagebuch/tree": () => tree("Tagebuch", ["heute.md"]),
    "GET /api/vaults/Work/publications": () => json(200, { publications: [], unpublishable: [] }),
    "GET /api/notes/*": (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      return json(200, { path, content: `Text of ${path}.`, version: "v1", lastWriter: "ada", lastWriteAt: "2026-11-17T09:00:00Z" });
    },
    "GET /api/version/*": (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/version".length));
      return json(200, { path, version: "v1", lastWriter: "ada", lastWriteAt: "2026-11-17T09:00:00Z" });
    },
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/skills/marketplaces": () => json(200, { enabled: false, marketplaces: [] }),
    "POST /api/ws-ticket": () => json(503, { error: "later" }),
    "PUT /api/account/discreet/open-note": () => noContent(),
    "GET /api/account/favourites": () => json(200, { favourites: held }),
    "PUT /api/account/favourites": async (r) => {
      const body = (await r.json()) as { favourites: FavouriteInput[] };
      puts.push(body.favourites);
      if (answer.put) return answer.put;
      held = body.favourites.map((f) => ({ ...f, added: "2026-11-18T09:00:00Z" }));
      return json(200, { favourites: held });
    },
  });
  return { fetch, puts, at, answer };
}

const palette = () => screen.getByRole("dialog", { name: "Favourites and commands" });
const queryPalette = () => screen.queryByRole("dialog", { name: "Favourites and commands" });
const field = () => within(palette()).getByRole("combobox");
const options = () => within(palette()).queryAllByRole("option").map((o) => o.getAttribute("aria-label"));
/** The rows of one group of the palette, by its heading. */
const inGroup = (heading: string) => {
  const group = within(palette()).queryByRole("group", { name: heading });
  return group ? within(group).getAllByRole("option").map((o) => o.getAttribute("aria-label")) : [];
};
const crumbs = () => within(within(palette()).getByRole("navigation", { name: "Palette level" })).getAllByRole("button").map((b) => b.textContent);
const highlighted = () => within(palette()).getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true")?.getAttribute("aria-label");

async function shown(path = "/notes/Work/inbox.md", queryClient?: QueryClient) {
  const router = renderApp(path, queryClient);
  await screen.findByText(`Text of ${path.slice("/notes".length)}.`);
  return router;
}

const ctrlP = (target: Element = document.activeElement ?? document.body) => fireEvent.keyDown(target, { key: "p", code: "KeyP", ctrlKey: true });
const cmdP = (target: Element = document.activeElement ?? document.body) => fireEvent.keyDown(target, { key: "p", code: "KeyP", metaKey: true });

describe("the palette's ways in", () => {
  it("Ctrl+P opens it, also from the editor", async () => {
    signedInApi();
    await shown();
    const write = await screen.findByRole("button", { name: "Write" });
    await waitFor(() => expect(write).toBeEnabled());
    await userEvent.click(write);
    // On its first load the editor replaces a stand-in; it takes the focus once it is in.
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Markdown source" })).toHaveFocus());
    const source = screen.getByRole("textbox", { name: "Markdown source" });
    const event = new KeyboardEvent("keydown", { key: "p", code: "KeyP", ctrlKey: true, bubbles: true, cancelable: true });
    act(() => void source.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByRole("dialog", { name: "Favourites and commands" })).toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  it("Cmd+P opens it on a Mac and Ctrl+P does not", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    signedInApi();
    await shown();
    ctrlP();
    expect(queryPalette()).not.toBeInTheDocument();
    cmdP();
    expect(await screen.findByRole("dialog", { name: "Favourites and commands" })).toBeInTheDocument();
  });

  it("not over a dialog", async () => {
    signedInApi();
    await shown();
    await userEvent.click(screen.getByRole("button", { name: "Open file tree" }));
    await screen.findByRole("dialog", { name: "File tree" });
    ctrlP();
    await act(async () => {});
    expect(queryPalette()).not.toBeInTheDocument();
  });

  it("over a window, as everywhere in the shell", async () => {
    signedInApi();
    const router = await shown();
    await navigateAway(router, "/console");
    await screen.findByRole("dialog", { name: "Console" }, { timeout: 5_000 });
    ctrlP();
    expect(await screen.findByRole("dialog", { name: "Favourites and commands" })).toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  it("Ctrl+P opens it by the key's place too, on a layout without Latin letters", async () => {
    signedInApi();
    await shown();
    fireEvent.keyDown(document.body, { key: "з", code: "KeyP", ctrlKey: true });
    expect(await screen.findByRole("dialog", { name: "Favourites and commands" })).toBeInTheDocument();
  });

  it("Ctrl+L stays the browser's where P's key types L (Dvorak)", async () => {
    signedInApi();
    await shown();
    fireEvent.keyDown(document.body, { key: "l", code: "KeyP", ctrlKey: true });
    await act(async () => {});
    expect(queryPalette()).not.toBeInTheDocument();
  });

  it("Ctrl+P again closes it", async () => {
    signedInApi();
    await shown();
    ctrlP();
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    ctrlP();
    await waitFor(() => expect(queryPalette()).not.toBeInTheDocument());
  });

  it("Esc closes and returns focus", async () => {
    signedInApi();
    await shown();
    const star = screen.getByRole("button", { name: "Favourites and commands (Ctrl+P)" });
    star.focus();
    ctrlP();
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    await userEvent.keyboard("{Escape}");
    expect(queryPalette()).not.toBeInTheDocument();
    expect(star).toHaveFocus();
  });

  it("the star in the top bar opens it", async () => {
    signedInApi();
    await shown();
    await userEvent.click(screen.getByRole("button", { name: "Favourites and commands (Ctrl+P)" }));
    expect(await screen.findByRole("dialog", { name: "Favourites and commands" })).toBeInTheDocument();
  });
});

async function openPalette(path?: string, queryClient?: QueryClient) {
  const router = await shown(path, queryClient);
  await userEvent.click(screen.getByRole("button", { name: "Favourites and commands (Ctrl+P)" }));
  await screen.findByRole("dialog", { name: "Favourites and commands" });
  return router;
}

describe("the empty palette", () => {
  it("is the top level: favourites, the open notes, Recent (5), the vaults, Create and Go to (spec §9.2)", async () => {
    signedInApi({ favourites: [{ kind: "command", id: "settings.vaults" }, { kind: "note", vault: "Work", path: "plan.md" }] });
    act(() => {
      for (const p of ["/Work/a.md", "/Work/b.md", "/Work/c.md", "/Work/d.md", "/Work/e.md"]) useEditor.getState().openNote(p);
    });
    await openPalette();
    await waitFor(() => expect(inGroup("Favourites")).toEqual(["Vaults, Settings", "plan, Work"]));
    expect(crumbs()).toEqual(["Kumbu²"]);
    expect(within(palette()).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["Favourites", "Open notes", "Recent", "Vaults", "Create", "Go to"]);
    expect(inGroup("Open notes")).toEqual(["inbox, Work"]);
    expect(inGroup("Recent")).toEqual(["e, Work", "d, Work", "c, Work", "b, Work"]);
    expect(inGroup("Vaults")).toEqual(["Work, Vault"]);
    expect(inGroup("Create")).toEqual(["New note, Create", "New note from template…, Create", "Today's note, Create", "This week's note, Create", "New vault…, Create"]);
    expect(inGroup("Go to")).toEqual(["What's on, Me", "Recent changes, Open", "Settings"]);
    expect(within(palette()).queryByText("Star anything here to keep it on top.")).not.toBeInTheDocument();
  });

  it("names the new discoveries at the top, from what Callouts last read, and leads there (spec §11.12)", async () => {
    signedInApi();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const found = (heading: string) => ({ path: "/Work/Report.md", line: 3, type: "inferred", fold: "", title: "", writer: null, heading });
    queryClient.setQueryData(["callouts", "open"], { callouts: [found("A"), found("B")], near: [], types: {}, more: 0 });
    const router = await openPalette(undefined, queryClient);
    await waitFor(() => expect(inGroup("Go to")).toEqual(["✦ 2 new discoveries, Me", "What's on, Me", "Recent changes, Open", "Settings"]));
    await userEvent.click(within(palette()).getByRole("option", { name: "✦ 2 new discoveries, Me" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/me/callouts"));
  });

  it("all of the top level is reachable with the arrows", async () => {
    signedInApi();
    await openPalette();
    await waitFor(() => expect(inGroup("Go to")).toContain("Settings"));
    const all = options();
    expect(highlighted()).toBe(all[0]);
    for (const row of all.slice(1)) {
      await userEvent.keyboard("{ArrowDown}");
      expect(highlighted()).toBe(row);
    }
  });

  it("marks a favourite article with its source's W and says so, and her own note not", async () => {
    const article = { ...note("/Work/Friedrich Schiller.md"), source: true };
    signedInApi({
      favourites: [{ kind: "note", vault: "Work", path: "Friedrich Schiller.md" }, { kind: "note", vault: "Work", path: "plan.md" }],
      workTree: () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [article, note("/Work/plan.md")] } }),
    });
    await openPalette();
    await waitFor(() => expect(inGroup("Favourites")).toEqual(["Friedrich Schiller, Wikipedia article, Work", "plan, Work"]));
    const [schiller, plan] = within(within(palette()).getByRole("group", { name: "Favourites" })).getAllByRole("option");
    expect(within(schiller).getByText("W")).toHaveClass("text-kind-source");
    expect(within(plan).queryByText("W")).toBeNull();
  });

  it("with favourites, no hint while the trees are still on their way", async () => {
    let send = (_: Response) => {};
    let first = true;
    signedInApi({
      favourites: [{ kind: "note", vault: "Work", path: "plan.md" }],
      // The shell's first read answers; the palette's waits.
      workTree: () => (first ? ((first = false), tree("Work", ["inbox.md", "plan.md"])) : new Promise<Response>((resolve) => (send = resolve))),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await openPalette(undefined, queryClient);
    await waitFor(() => expect(queryClient.getQueryData(["favourites"])).toBeDefined());
    queryClient.removeQueries({ queryKey: ["tree", "Work"] });
    await userEvent.type(field(), "x");
    await userEvent.clear(field());
    await act(async () => {});
    expect(within(palette()).queryByText("Star anything here to keep it on top.")).not.toBeInTheDocument();
    send(await tree("Work", ["inbox.md", "plan.md"]));
  });

  it("Recent leaves out the notes already shown under Favourites", async () => {
    signedInApi({ favourites: [{ kind: "note", vault: "Work", path: "inbox.md" }] });
    await openPalette();
    await waitFor(() => expect(inGroup("Favourites")).toEqual(["inbox, Work"]));
    expect(within(palette()).queryByRole("group", { name: "Open notes" })).not.toBeInTheDocument();
    expect(within(palette()).queryByRole("group", { name: "Recent" })).not.toBeInTheDocument();
  });

  it('without favourites: "Star anything here to keep it on top."', async () => {
    signedInApi();
    await openPalette();
    expect(await within(palette()).findByText("Star anything here to keep it on top.")).toBeInTheDocument();
    expect(inGroup("Favourites")).toEqual([]);
    expect(inGroup("Open notes")).toEqual(["inbox, Work"]);
  });
});

describe("rows", () => {
  it("Enter on a row navigates", async () => {
    signedInApi();
    const router = await openPalette();
    await userEvent.type(field(), "plan");
    await waitFor(() => expect(highlighted()).toBe("plan, Work"));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/plan.md"));
    expect(queryPalette()).not.toBeInTheDocument();
    expect(await screen.findByText("Text of /Work/plan.md.")).toBeInTheDocument();
  });

  it("Enter on ✕ closes it, without opening a row", async () => {
    signedInApi();
    const router = await openPalette();
    await userEvent.type(field(), "plan");
    await waitFor(() => expect(highlighted()).toBe("plan, Work"));
    within(palette()).getByRole("button", { name: "Close" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(queryPalette()).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe("/notes/Work/inbox.md");
  });

  it("opened again, it reads no tree again while they are fresh", async () => {
    const { fetch } = signedInApi();
    await openPalette();
    await waitFor(() => expect(options()).toContain("inbox, Work"));
    const reads = () => fetch.mock.calls.filter(([r]) => new URL((r as Request).url).pathname === "/api/vaults/Work/tree").length;
    const before = reads();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Favourites and commands (Ctrl+P)" }));
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    await act(async () => {});
    expect(reads()).toBe(before);
  });

  it("reads a vault's tree only once a name is typed", async () => {
    const { fetch } = signedInApi({ homeTree: () => tree("Home", ["garden.md"]) });
    const reads = (vault: string) => fetch.mock.calls.filter(([r]) => new URL((r as Request).url).pathname === `/api/vaults/${vault}/tree`).length;
    await openPalette();
    await within(palette()).findByText("Star anything here to keep it on top.");
    await act(async () => {});
    expect(reads("Home")).toBe(0);
    await userEvent.type(field(), "garden");
    await waitFor(() => expect(options()).toContain("garden, Home"));
    expect(reads("Home")).toBe(1);
  });

  it("a note favourite's vault has its tree read when the palette opens", async () => {
    signedInApi({ favourites: [{ kind: "note", vault: "Home", path: "garden.md" }], homeTree: () => tree("Home", ["garden.md"]) });
    await openPalette();
    await waitFor(() => expect(inGroup("Favourites")).toEqual(["garden, Home"]));
  });

  it("arrow keys move the highlight", async () => {
    signedInApi();
    await openPalette();
    await userEvent.type(field(), "settings");
    await waitFor(() => expect(highlighted()).toBe("Settings"));
    const all = options();
    await userEvent.keyboard("{ArrowDown}");
    expect(highlighted()).toBe(all[1]);
    expect(field()).toHaveAttribute("aria-activedescendant", within(palette()).getAllByRole("option")[1].id);
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    expect(highlighted()).toBe(all.at(-1));
  });

  it("Ctrl+D toggles the highlighted row's favourite", async () => {
    const { puts } = signedInApi();
    await openPalette();
    await within(palette()).findByText("Star anything here to keep it on top.");
    await userEvent.type(field(), "appearance");
    await waitFor(() => expect(highlighted()).toBe("General › Appearance, Settings"));
    const event = new KeyboardEvent("keydown", { key: "d", code: "KeyD", ctrlKey: true, bubbles: true, cancelable: true });
    act(() => void field().dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(puts).toEqual([[{ kind: "command", id: "settings.appearance" }]]));
    expect(within(palette()).getByRole("button", { name: "Remove General › Appearance from favourites" })).toHaveAttribute("aria-pressed", "true");
  });

  it("the row's star toggles it", async () => {
    const { puts } = signedInApi({ favourites: [{ kind: "note", vault: "Work", path: "plan.md" }] });
    const router = await openPalette();
    const star = await within(palette()).findByRole("button", { name: "Remove plan from favourites" });
    await userEvent.click(star);
    await waitFor(() => expect(puts).toEqual([[]]));
    // The star only toggles: the row isn't opened.
    expect(router.state.location.pathname).toBe("/notes/Work/inbox.md");
    expect(palette()).toBeInTheDocument();
  });

  it("the last row is \"Search note contents for “plan”\" and hands over the text", async () => {
    signedInApi();
    await openPalette();
    await userEvent.type(field(), "plan");
    await waitFor(() => expect(options().at(-1)).toBe("Search note contents for “plan”"));
    await userEvent.click(within(palette()).getByRole("option", { name: "Search note contents for “plan”" }));
    expect(await screen.findByRole("dialog", { name: "Search" })).toBeInTheDocument();
    expect(useEditor.getState().overlay).toBe("search");
    expect(useEditor.getState().searchQuery).toBe("plan");
  });

  it("a hidden discreet vault leaves no row", async () => {
    signedInApi({ shown: true });
    await openPalette();
    await userEvent.type(field(), "tagebuch");
    await waitFor(() => expect(options()).toContain("Tagebuch, Vault"));
    act(() => useDiscreet.setState({ revealed: false }));
    await waitFor(() => expect(options()).toEqual(["Search note contents for “tagebuch”"]));
  });

  it("a note favourite whose note isn't in its vault's tree is not shown", async () => {
    signedInApi({ favourites: [{ kind: "note", vault: "Work", path: "gone.md" }, { kind: "note", vault: "Work", path: "plan.md" }] });
    await openPalette();
    await waitFor(() => expect(inGroup("Favourites")).toEqual(["plan, Work"]));
  });

  const toggleAppearance = async () => {
    await userEvent.type(field(), "appearance");
    await waitFor(() => expect(highlighted()).toBe("General › Appearance, Settings"));
    await userEvent.keyboard("{Control>}d{/Control}");
  };

  it("the next write drops it", async () => {
    const { puts } = signedInApi({ favourites: [{ kind: "note", vault: "Work", path: "gone.md" }, { kind: "note", vault: "Work", path: "plan.md" }] });
    await openPalette();
    await waitFor(() => expect(options()).toContain("plan, Work"));
    await toggleAppearance();
    await waitFor(() => expect(puts).toEqual([[{ kind: "note", vault: "Work", path: "plan.md" }, { kind: "command", id: "settings.appearance" }]]));
  });

  it("a favourite added after the tree was read and missing from it is kept: another device starred it", async () => {
    const { puts } = signedInApi({ favourites: [{ kind: "note", vault: "Work", path: "new.md", added: new Date().toISOString() }] });
    await openPalette();
    await waitFor(() => expect(options()).toContain("inbox, Work"));
    await toggleAppearance();
    await waitFor(() => expect(puts).toEqual([[{ kind: "note", vault: "Work", path: "new.md" }, { kind: "command", id: "settings.appearance" }]]));
  });

  it("the highlight stays on its row when Ctrl+D moves it to the favourites", async () => {
    signedInApi();
    const router = await openPalette();
    await userEvent.type(field(), "plan");
    await waitFor(() => expect(highlighted()).toBe("plan, Work"));
    await userEvent.keyboard("{Control>}d{/Control}");
    await waitFor(() => expect(options()[0]).toBe("plan, Work"));
    expect(highlighted()).toBe("plan, Work");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/plan.md"));
  });

  it("in the empty palette, Ctrl+D twice on a favourite stars it again, not its neighbour", async () => {
    const { puts } = signedInApi({ favourites: [{ kind: "note", vault: "Work", path: "inbox.md" }, { kind: "command", id: "settings.vaults" }] });
    await openPalette();
    await waitFor(() => expect(inGroup("Favourites")).toEqual(["inbox, Work", "Vaults, Settings"]));
    expect(highlighted()).toBe("inbox, Work");
    await userEvent.keyboard("{Control>}d{/Control}");
    // Off the favourites, it stands under the open notes.
    await waitFor(() => expect(inGroup("Favourites")).toEqual(["Vaults, Settings"]));
    expect(inGroup("Open notes")).toEqual(["inbox, Work"]);
    expect(highlighted()).toBe("inbox, Work");
    await userEvent.keyboard("{Control>}d{/Control}");
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]).toEqual([{ kind: "command", id: "settings.vaults" }, { kind: "note", vault: "Work", path: "inbox.md" }]);
  });

  it("says why a star could not be kept, under the field, until the next change", async () => {
    const { answer } = signedInApi();
    answer.put = json(400, { error: "Your favourites are full (200)." });
    await openPalette();
    await within(palette()).findByText("Star anything here to keep it on top.");
    await toggleAppearance();
    expect(await within(palette()).findByRole("status")).toHaveTextContent("Your favourites are full (200).");
    answer.put = null;
    await userEvent.keyboard("{Control>}d{/Control}");
    await waitFor(() => expect(within(palette()).queryByRole("status")).not.toBeInTheDocument());
  });

  it("a favourite of a vault whose tree hasn't loaded is kept", async () => {
    const { puts } = signedInApi({
      favourites: [{ kind: "note", vault: "Home", path: "garden.md" }, { kind: "note", vault: "Work", path: "gone.md" }],
      homeTree: () => json(500, { error: "Broken." }),
    });
    await openPalette();
    await waitFor(() => expect(options()).toContain("inbox, Work"));
    await toggleAppearance();
    await waitFor(() => expect(puts).toEqual([[{ kind: "note", vault: "Home", path: "garden.md" }, { kind: "command", id: "settings.appearance" }]]));
  });

  it("a tree with notes that don't open drops nothing: the note may be one of them", async () => {
    const { puts } = signedInApi({
      favourites: [{ kind: "note", vault: "Work", path: "broken.md" }],
      workTree: () => json(200, { damaged: 1, root: { name: "Work", path: "/Work", folders: [], notes: [note("/Work/inbox.md"), note("/Work/plan.md")] } }),
    });
    await openPalette();
    await waitFor(() => expect(options()).toContain("inbox, Work"));
    await toggleAppearance();
    await waitFor(() => expect(puts).toEqual([[{ kind: "note", vault: "Work", path: "broken.md" }, { kind: "command", id: "settings.appearance" }]]));
  });

  it("closes when the discreet vaults are hidden again, and opens again with an empty field", async () => {
    const { at } = signedInApi({ shown: true });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = await openPalette(undefined, queryClient);
    await userEvent.type(field(), "heute");
    await waitFor(() => expect(options()).toContain("heute, Tagebuch"));
    at.shown = false;
    await act(() => hideAgain(queryClient, router.navigate, { tell: false, pathname: router.state.location.pathname }));
    expect(queryPalette()).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Favourites and commands (Ctrl+P)" }));
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    expect(field()).toHaveValue("");
  });
});

describe("the levels (UX package spec §9.2–9.4)", () => {
  it("a vault's level: Open, its notes opened lately, Manage and Danger, its menu's labels", async () => {
    signedInApi();
    await openPalette();
    await waitFor(() => expect(inGroup("Vaults")).toEqual(["Work, Vault"]));
    await userEvent.click(within(palette()).getByRole("option", { name: "Work, Vault" }));
    expect(crumbs()).toEqual(["Kumbu²", "Work"]);
    await waitFor(() => expect(inGroup("Danger")).toEqual(["Delete vault…, Work"]));
    expect(inGroup("Open")).toEqual(["Board, Work", "Calendar, Work", "Gallery, Work", "History…, Work", "Trash, Work"]);
    expect(inGroup("Notes in Work")).toEqual(["inbox, Work"]);
    expect(inGroup("Manage")).toEqual(expect.arrayContaining(["Upload…, Work", "Share Work…, Work", "Agent access…, Work", "Connect Obsidian…, Work", "Export as ZIP…, Work", "Rename vault…, Work"]));
    // The breadcrumb's first token goes back to the top.
    await userEvent.click(within(within(palette()).getByRole("navigation", { name: "Palette level" })).getByRole("button", { name: "Kumbu²" }));
    expect(crumbs()).toEqual(["Kumbu²"]);
  });

  it("Tab opens the highlighted row's level; Escape clears the field first, then closes", async () => {
    signedInApi();
    await openPalette();
    await userEvent.type(field(), "work");
    await waitFor(() => expect(highlighted()).toBe("Work, Vault"));
    await userEvent.keyboard("{Tab}");
    expect(crumbs()).toEqual(["Kumbu²", "Work"]);
    expect(field()).toHaveValue("");
    expect(field()).toHaveFocus();
    await userEvent.type(field(), "x");
    await userEvent.keyboard("{Escape}");
    expect(field()).toHaveValue("");
    expect(palette()).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(queryPalette()).not.toBeInTheDocument());
  });

  it("\"share\" offers Share Work…, and lists no note for its vault's name: titles, not paths", async () => {
    signedInApi({ workTree: () => tree("Work", ["inbox.md", "plan.md", "Shared notes.md"]) });
    await openPalette();
    await userEvent.type(field(), "share");
    await waitFor(() => expect(inGroup("Everywhere")).toContain("Share Work…, Work"));
    expect(inGroup("Everywhere")).toContain("Shared notes, Work");
    await userEvent.clear(field());
    await userEvent.type(field(), "work");
    await waitFor(() => expect(options()).toContain("Work, Vault"));
    expect(options().filter((o) => o === "inbox, Work" || o === "plan, Work")).toEqual([]);
  });

  it("a title starting with the words comes before one with a word starting with them, before one holding them", async () => {
    signedInApi({ workTree: () => tree("Work", ["inbox.md", "Ideas.md", "My idea.md", "Bigideas.md"]) });
    await openPalette();
    await userEvent.type(field(), "idea");
    await waitFor(() => expect(inGroup("Everywhere")).toEqual(expect.arrayContaining(["Ideas, Work", "My idea, Work", "Bigideas, Work"])));
    const found = inGroup("Everywhere").filter((o) => o?.endsWith(", Work") && !o.startsWith("Work"));
    expect(found).toEqual(["Ideas, Work", "My idea, Work", "Bigideas, Work"]);
  });

  it("caps a group, with Show all {n}", async () => {
    signedInApi({ workTree: () => tree("Work", ["inbox.md", ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Plan ${n}.md`)]) });
    await openPalette();
    await userEvent.type(field(), "plan");
    const more = await within(palette()).findByRole("option", { name: /^Show all \d+$/ });
    expect(inGroup("Everywhere").filter((o) => o?.startsWith("Plan "))).toHaveLength(5);
    await userEvent.click(more);
    expect(inGroup("Everywhere").filter((o) => o?.startsWith("Plan "))).toHaveLength(8);
  });

  it("Settings › lists the settings pages with their section", async () => {
    signedInApi();
    await openPalette();
    await waitFor(() => expect(inGroup("Go to")).toContain("Settings"));
    await userEvent.click(within(palette()).getByRole("option", { name: "Settings" }));
    expect(crumbs()).toEqual(["Kumbu²", "Settings"]);
    expect(inGroup("Settings")).toEqual(expect.arrayContaining(["General › Appearance, Settings", "Access › API keys, Settings"]));
  });
});

describe("the note's actions", () => {
  /** Enter on the open note's row opens its level. */
  const toNoteLevel = async () => {
    await waitFor(() => expect(highlighted()).toBe("inbox, Work"));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(crumbs()).toEqual(["Kumbu²", "Work", "inbox"]));
  };

  it("are the open note's level, in the note menu's blocks (spec §9.2)", async () => {
    signedInApi();
    await openPalette();
    // The open note's row opens its level: it ends in ›.
    expect(within(palette()).getByRole("option", { name: "inbox, Work" }).querySelector("svg:last-child")).not.toBeNull();
    await toNoteLevel();
    expect(within(palette()).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["View", "History", "Copy", "Organise", "Publish", "Danger"]);
    // Placed with the note's title; the history entry is the note's, not the vault's History.
    expect(inGroup("History")).toEqual(["Note history…, inbox", "Who wrote what, inbox"]);
    expect(inGroup("Danger")).toEqual(["Move to trash, inbox"]);
    expect(inGroup("Organise")).toEqual(expect.arrayContaining(["Add to favourites, inbox", "Rename or move…, inbox", "Flag, inbox"]));
  });

  it("are found Everywhere at the top level, with the note beside them", async () => {
    signedInApi();
    await openPalette();
    await userEvent.type(field(), "trash");
    await waitFor(() => expect(inGroup("Everywhere")).toContain("Move to trash, inbox"));
  });

  it("not_in_the_empty_top_level", async () => {
    signedInApi();
    await openPalette();
    await waitFor(() => expect(inGroup("Open notes")).toEqual(["inbox, Work"]));
    expect(options()).not.toContain("Move to trash, inbox");
  });

  it("not_without_a_note", async () => {
    signedInApi();
    renderApp({ pathname: "/", state: { overview: true } });
    await userEvent.click(await screen.findByRole("button", { name: "Favourites and commands (Ctrl+P)" }));
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    await userEvent.type(field(), "note");
    await waitFor(() => expect(options()).toContain("Search note contents for “note”"));
    expect(options().filter((o) => o?.startsWith("Note history…"))).toEqual([]);
  });

  it("no_star_and_ctrl_d_does_nothing", async () => {
    const { puts } = signedInApi();
    await openPalette();
    await userEvent.type(field(), "move to trash");
    await waitFor(() => expect(highlighted()).toBe("Move to trash, inbox"));
    expect(within(within(palette()).getByRole("option", { name: "Move to trash, inbox" })).queryByRole("button")).not.toBeInTheDocument();
    const event = new KeyboardEvent("keydown", { key: "d", code: "KeyD", ctrlKey: true, bubbles: true, cancelable: true });
    act(() => void field().dispatchEvent(event));
    await act(async () => {});
    expect(puts).toEqual([]);
    expect(highlighted()).toBe("Move to trash, inbox");
  });

  it("move_to_trash_asks_nothing", async () => {
    const { fetch } = signedInApi();
    await openPalette();
    await userEvent.type(field(), "move to trash");
    await waitFor(() => expect(highlighted()).toBe("Move to trash, inbox"));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(fetch.mock.calls.some(([r]) => (r as Request).method === "DELETE")).toBe(true));
    expect(screen.queryByRole("dialog", { name: /inbox/ })).not.toBeInTheDocument();
  });

  it("the_note_title_finds_notes_not_its_actions", async () => {
    signedInApi({ workTree: () => tree("Work", ["inbox.md", "plan-2026.md"]) });
    await openPalette("/notes/Work/plan.md");
    await userEvent.type(field(), "plan");
    await waitFor(() => expect(highlighted()).toBe("plan, Work"));
    await waitFor(() => expect(inGroup("Everywhere")).toContain("plan-2026, Work"));
    expect(options().filter((o) => o?.endsWith(", plan"))).toEqual([]);
  });

  it("pub_finds_publish", async () => {
    signedInApi({ publish: true });
    await openPalette();
    await userEvent.type(field(), "pub");
    await waitFor(() => expect(options()).toContain("Publish…, inbox"));
  });

  it("find_in_note_leaves_the_focus_in_the_find_field", async () => {
    signedInApi();
    await openPalette();
    await userEvent.type(field(), "find in note");
    await waitFor(() => expect(highlighted()).toBe("Find in note, inbox"));
    await userEvent.keyboard("{Enter}");
    const find = await screen.findByRole("searchbox", { name: "Find in note" });
    await act(async () => {});
    expect(queryPalette()).not.toBeInTheDocument();
    expect(find).toHaveFocus();
  });

  it("over_a_window_the_window_closes_before_the_action_runs", async () => {
    signedInApi();
    const router = await shown();
    await navigateAway(router, "/console");
    await screen.findByRole("dialog", { name: "Console" }, { timeout: 5_000 });
    ctrlP();
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    await userEvent.type(field(), "rename or move");
    await waitFor(() => expect(highlighted()).toBe("Rename or move…, inbox"));
    await userEvent.keyboard("{Enter}");
    const question = await screen.findByRole("dialog", { name: "Rename or move inbox" });
    expect(question.closest("[inert]")).toBeNull();
    await waitFor(() => expect(question.contains(document.activeElement)).toBe(true));
  });

  it("over_a_window_insert_template_opens_the_list_once_the_window_is_gone", async () => {
    signedInApi();
    const router = await shown();
    await userEvent.click(await screen.findByRole("button", { name: "Write" }));
    await screen.findByRole("textbox", { name: "Markdown source" });
    await navigateAway(router, "/console");
    await screen.findByRole("dialog", { name: "Console" }, { timeout: 5_000 });
    ctrlP();
    await screen.findByRole("dialog", { name: "Favourites and commands" });
    await userEvent.type(field(), "insert template");
    await waitFor(() => expect(highlighted()).toBe("Insert template, inbox"));
    await userEvent.keyboard("{Enter}");
    const find = await screen.findByRole("combobox", { name: "Find a template" });
    expect(find.closest("[inert]")).toBeNull();
    await waitFor(() => expect(find).toHaveFocus());
  });

  it("the_palette_closes_before_the_action_runs", async () => {
    signedInApi();
    await openPalette();
    await userEvent.type(field(), "rename or move");
    await waitFor(() => expect(highlighted()).toBe("Rename or move…, inbox"));
    await userEvent.keyboard("{Enter}");
    const question = await screen.findByRole("dialog", { name: "Rename or move inbox" });
    expect(queryPalette()).not.toBeInTheDocument();
    await waitFor(() => expect(question.contains(document.activeElement)).toBe(true));
  });
});

describe("an action waiting for its window to close", () => {
  afterEach(() => {
    vi.useRealTimers();
    useWindows.setState({ open: false });
  });

  it("runs_at_once_when_the_window_is_already_gone", () => {
    const action = vi.fn();
    afterWindow(action);
    expect(action).toHaveBeenCalledOnce();
  });

  it("runs_once_the_window_closes", () => {
    vi.useFakeTimers();
    useWindows.setState({ open: true });
    const action = vi.fn();
    afterWindow(action);
    vi.advanceTimersByTime(500);
    useWindows.setState({ open: false });
    expect(action).toHaveBeenCalledOnce();
  });

  it("is_dropped_when_the_window_stays_past_a_second", () => {
    vi.useFakeTimers();
    useWindows.setState({ open: true });
    const action = vi.fn();
    afterWindow(action);
    vi.advanceTimersByTime(1000);
    useWindows.setState({ open: false });
    expect(action).not.toHaveBeenCalled();
  });
});
