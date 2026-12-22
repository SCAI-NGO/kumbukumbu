// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyLanguage, i18n } from "../i18n/i18n";
import { useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";
import { aboutPath } from "./api";

afterEach(async () => {
  cleanup();
  await applyLanguage("system");
  await i18n.changeLanguage("en");
  vi.unstubAllGlobals();
  useOfflineMode.setState({ offline: false });
  useSession.getState().reset();
  useEditor.getState().reset();
  delete (document as { fullscreenElement?: unknown }).fullscreenElement;
});

document.documentElement.requestFullscreen = vi.fn(() => Promise.resolve());

const ARTICLE = "/Wiki/People/Friedrich Schiller.md";
const MINE = "/Wiki/People/Mine.md";
const german = "# Friedrich Schiller\n\nSchiller war ein Dichter.\n\n## Leben\n\nIn Marbach geboren.\n";
const english = "# Friedrich Schiller\n\nSchiller was a poet.\n\n## Life\n\nBorn in Marbach.\n";
const entry = (path: string, source: boolean) => ({ name: path.split("/").at(-1)!, path, size: 10, kind: "note", mediaType: "text/markdown", source });
const state = {
  main: "de",
  view: "de",
  mayMain: true,
  languages: ["de", "en"],
  newer: ["de", "en"],
  gained: ["fr"],
  url: "https://de.wikipedia.org/wiki/Friedrich_Schiller",
  stored: {
    de: { title: "Friedrich Schiller", at: "2026-12-03T10:12:00Z", url: "https://de.wikipedia.org/wiki/Friedrich_Schiller" },
    en: { title: "Friedrich Schiller", at: "2026-12-01T08:00:00Z", url: "https://en.wikipedia.org/wiki/Friedrich_Schiller" },
  },
};

const pathOf = (r: Request, prefix: string) => decodeURIComponent(new URL(r.url).pathname.slice(prefix.length));

/** Her vault with the article and a note of her own beside it; `taken`: names already there for a new note. */
function server({
  taken = [] as string[],
  newer = state.newer,
  gained = state.gained,
  text,
  marks = {},
  view = state.view,
  mayMain = state.mayMain,
  level = "owner",
  offered = true,
  vaults,
}: {
  taken?: string[];
  newer?: string[];
  gained?: string[];
  text?: (lang: string) => Response | Promise<Response>;
  marks?: Record<string, boolean>;
  /** The reader's first stored language. */
  view?: string;
  mayMain?: boolean;
  level?: string;
  /** Whether the server offers Wikipedia (`KUMBU_WIKIPEDIA`). */
  offered?: boolean;
  /** The vault list waits for it, as after a hard reload, when the article can come first. */
  vaults?: Promise<void>;
} = {}) {
  const puts: { path: string; content: string }[] = [];
  const updates: unknown[] = [];
  const mains: unknown[] = [];
  const elsewhere = { writes: 0 };
  const asked = { state: 0, note: 0, text: [] as string[] };
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": async () => {
      await vaults;
      return json(200, [{ name: "Wiki", notes: 2, canWrite: level !== "read", level }]);
    },
    "GET /api/account/wikipedia": () => json(200, { languages: ["de", "en"], all: ["de", "en", "fr"], offered }),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Wiki/tree": () =>
      json(200, { damaged: 0, root: { name: "Wiki", path: "/Wiki", notes: [], folders: [{ name: "People", path: "/Wiki/People", folders: [], notes: [entry(ARTICLE, true), entry(MINE, false)] }] } }),
    "GET /api/notes/*": (r) => {
      const path = pathOf(r, "/api/notes");
      if (path === ARTICLE) asked.note++;
      const written = puts.find((p) => p.path === path);
      const content = path === ARTICLE ? german : (written?.content ?? "# Mine\n");
      return json(200, { path, content, version: "v1", lastWriter: "ada", lastWriteAt: `2026-12-03T10:${12 + updates.length + elsewhere.writes}:00Z`, current: true, source: path === ARTICLE, ...(path === ARTICLE ? marks : {}) });
    },
    "PUT /api/notes/*": async (r) => {
      const path = pathOf(r, "/api/notes");
      if (taken.includes(path)) return json(409, { error: "A note of that name is there." });
      const { content } = (await r.json()) as { content: string };
      puts.push({ path, content });
      return json(201, { path, content, version: "v2", lastWriter: "ada", lastWriteAt: "2026-12-12T10:00:00Z", current: true, source: false });
    },
    "GET /api/version/*": (r) => json(200, { path: pathOf(r, "/api/version"), version: "v1", lastWriter: "Wikipedia", lastWriteAt: `2026-12-03T10:${12 + updates.length + elsewhere.writes}:00Z` }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/vaults/Wiki/calendar/entry": () => json(200, { entry: null, couldntRead: null, canWrite: true }),
    "GET /api/wikipedia/state": (r) => {
      asked.state++;
      expect(new URL(r.url).searchParams.get("path")).toBe(ARTICLE);
      return json(200, { ...state, newer, gained, view, mayMain });
    },
    "GET /api/wikipedia/text": (r) => {
      const lang = new URL(r.url).searchParams.get("lang")!;
      asked.text.push(lang);
      return text ? text(lang) : json(200, { markdown: lang === "en" ? english : german });
    },
    "POST /api/wikipedia/update": async (r) => {
      updates.push(await r.json());
      return json(200, [{ input: ARTICLE, path: ARTICLE, refusal: null }]);
    },
    "POST /api/wikipedia/main": async (r) => {
      mains.push(await r.json());
      return noContent();
    },
  });
  return { puts, updates, mains, asked, elsewhere };
}

const bar = () => screen.findByRole("region", { name: "Wikipedia article" });
/** The language switch: a button naming the language shown, opening a menu of the article's languages. */
const switcher = (region: HTMLElement) => within(region).getByRole("button", { name: /^Language shown/ });
const choose = async (region: HTMLElement, name: string) => {
  await userEvent.click(switcher(region));
  await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: new RegExp(`^${name}`) }));
};

describe("reading a Wikipedia article", () => {
  it("shows the source, the language shown and the date of its revision, and offers no Write", async () => {
    server();
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();

    expect(region).toHaveTextContent("Wikipedia");
    // The bar says what it is already: its W isn't said a second time.
    expect(within(region).queryByRole("img", { name: "Wikipedia article" })).toBeNull();
    expect(region.querySelector('[data-source="wikipedia"]')).toHaveAttribute("aria-hidden", "true");
    expect(switcher(region)).toHaveAccessibleName("Language shown: German");
    await userEvent.click(switcher(region));
    // The main language is marked, and can be chosen as any other; the one shown is ticked.
    expect(screen.getByRole("menuitemcheckbox", { name: /^German,\s*main$/ })).toBeEnabled();
    expect(screen.getByRole("menuitemcheckbox", { name: /^German,\s*main$/ })).toBeChecked();
    expect(screen.getByRole("menuitemcheckbox", { name: "English" })).not.toBeChecked();
    await userEvent.keyboard("{Escape}");
    expect(region).toHaveTextContent("as of 3 Dec 2026");
    expect(region).toHaveTextContent("CC BY-SA");
    expect(await screen.findByText("Schiller war ein Dichter.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Write" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Write" })).toHaveAttribute("title", "Wikipedia articles aren't edited here.");
  });

  it("shows the English text for this view only when English is chosen, and the note again when switched back", async () => {
    const { puts, asked } = server();
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await screen.findByText("Schiller war ein Dichter.");

    await choose(region, "English");
    expect(await screen.findByText("Schiller was a poet.")).toBeInTheDocument();
    expect(screen.queryByText("Schiller war ein Dichter.")).toBeNull();
    expect(region).toHaveTextContent("as of 1 Dec 2026");
    expect(within(region).getByRole("link", { name: "Open on Wikipedia" })).toHaveAttribute("href", "https://en.wikipedia.org/wiki/Friedrich_Schiller");

    await choose(region, "German");
    expect(await screen.findByText("Schiller war ein Dichter.")).toBeInTheDocument();
    // The stored language is the note itself, never asked for; nothing is written.
    expect(asked.text).toEqual(["en"]);
    expect(puts).toEqual([]);
  });

  it("opens on a hard reload, its vault's rights coming in after the article", async () => {
    let listed = () => {};
    server({ vaults: new Promise<void>((resolve) => (listed = resolve)) });
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await screen.findByText("Schiller war ein Dichter.");

    await act(async () => listed());

    expect(await within(region).findByRole("button", { name: "Update" })).toBeInTheDocument();
    expect(screen.queryByText("This page didn't load")).toBeNull();
  });

  it("gives the side panel's outline the headings of the language shown", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 80rem)" || query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
    server();
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await screen.findByText("Schiller war ein Dichter.");
    const panel = screen.getByRole("complementary", { name: "Side panel" });
    await userEvent.click(within(panel).getByRole("tab", { name: "Outline" }));
    expect(await within(panel).findByRole("button", { name: "Leben" })).toBeInTheDocument();

    await choose(region, "English");

    expect(await within(panel).findByRole("button", { name: "Life" })).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Leben" })).toBeNull();

    await choose(region, "German");

    expect(await within(panel).findByRole("button", { name: "Leben" })).toBeInTheDocument();
  });

  it("links the shown language's article on Wikipedia in a new tab, without a referrer", async () => {
    server();
    renderApp(`/notes${ARTICLE}`);
    const link = within(await bar()).getByRole("link", { name: "Open on Wikipedia" });

    expect(link).toHaveAttribute("href", "https://de.wikipedia.org/wiki/Friedrich_Schiller");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveTextContent("Open on Wikipedia ↗");
  });

  it("starts in the reader's first stored language, which isn't the main one, and says only her view changes", async () => {
    const { asked, puts } = server({ view: "en" });
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();

    expect(await screen.findByText("Schiller was a poet.")).toBeInTheDocument();
    expect(switcher(region)).toHaveAccessibleName("Language shown: English");
    await userEvent.click(switcher(region));
    expect(screen.getByRole("menuitemcheckbox", { name: "English" })).toBeChecked();
    expect(screen.getByRole("menuitemcheckbox", { name: /^German,\s*main$/ })).not.toBeChecked();
    await userEvent.keyboard("{Escape}");
    expect(within(region).getByRole("link", { name: "Open on Wikipedia" })).toHaveAttribute("href", "https://en.wikipedia.org/wiki/Friedrich_Schiller");
    expect(region).toHaveTextContent("Only your view changes. Search, the shell and publishing use German.");
    expect(asked.text).toEqual(["en"]);
    expect(puts).toEqual([]);
  });

  it("says nothing of views in the main language", async () => {
    server();
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await screen.findByText("Schiller war ein Dichter.");

    expect(region).not.toHaveTextContent("Only your view changes");
    expect(within(region).queryByRole("button", { name: /the main language/ })).toBeNull();
    expect(region).not.toHaveTextContent("Only maintainers set the main language.");
  });

  it("lets a maintainer make the language she reads the main one", async () => {
    const { mains, asked } = server();
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await screen.findByText("Schiller war ein Dichter.");

    await choose(region, "English");
    await screen.findByText("Schiller was a poet.");
    await userEvent.click(within(region).getByRole("button", { name: "Make English the main language" }));

    await waitFor(() => expect(mains).toEqual([{ path: ARTICLE, language: "en" }]));
    await waitFor(() => expect(asked.state).toBe(2));
  });

  it("tells anyone else that only maintainers set the main language", async () => {
    server({ view: "en", mayMain: false });
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await screen.findByText("Schiller was a poet.");

    expect(region).toHaveTextContent("Only maintainers set the main language.");
    expect(within(region).queryByRole("button", { name: /the main language/ })).toBeNull();
  });

  it("offers Update only to whoever may write", async () => {
    server({ level: "read" });
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();

    expect(await within(region).findByText(/Newer on Wikipedia: German, English/)).toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: "Update" })).toBeNull();
    expect(within(region).getByRole("link", { name: "Open on Wikipedia" })).toBeInTheDocument();
  });

  it("hides Update where the server has Wikipedia switched off, and keeps the bar and the link", async () => {
    server({ offered: false });
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await within(region).findByText("as of 3 Dec 2026", { exact: false });
    await screen.findByText("Schiller war ein Dichter.");

    expect(within(region).queryByRole("button", { name: "Update" })).toBeNull();
    expect(region).toHaveTextContent("CC BY-SA");
    expect(within(region).getByRole("link", { name: "Open on Wikipedia" })).toHaveAttribute("href", "https://de.wikipedia.org/wiki/Friedrich_Schiller");
  });

  it("names the languages newer on Wikipedia and those gained, and updates the article", async () => {
    const { updates, asked } = server();
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();

    expect(await within(region).findByText(/Newer on Wikipedia: German, English/)).toBeInTheDocument();
    expect(region).toHaveTextContent(/now also in French/i);
    // Once, as it opens.
    expect(asked.state).toBe(1);
    const notes = asked.note;

    await userEvent.click(within(region).getByRole("button", { name: "Update" }));

    expect(await within(region).findByRole("status")).toHaveTextContent("Updated.");
    expect(updates).toEqual([{ path: ARTICLE }]);
    await waitFor(() => expect(asked.state).toBeGreaterThan(1));
    await waitFor(() => expect(asked.note).toBeGreaterThan(notes));
  });

  it("shows the new text of another language after an update that left the main one, and so the version, as it was", async () => {
    let updated = false;
    const { updates } = server({ view: "en", text: () => json(200, { markdown: updated ? "# S\n\nSchiller was a playwright.\n" : english }) });
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await screen.findByText("Schiller was a poet.");

    updated = true;
    await userEvent.click(await within(region).findByRole("button", { name: "Update" }));

    expect(await screen.findByText("Schiller was a playwright.")).toBeInTheDocument();
    expect(updates).toHaveLength(1);
  });

  it("notices when someone else updated another language alone, the version staying as it was", async () => {
    const { elsewhere, asked } = server({ view: "en", text: () => json(200, { markdown: elsewhere.writes ? "# S\n\nSchiller was a playwright.\n" : english }) });
    renderApp(`/notes${ARTICLE}`);
    await screen.findByText("Schiller was a poet.");

    const before = asked.state;
    elsewhere.writes++;

    await userEvent.click(await screen.findByRole("button", { name: "Refresh" }, { timeout: 10_000 }));
    expect(await screen.findByText("Schiller was a playwright.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull());
    // What the bar says of its languages is read again as well.
    expect(asked.state).toBeGreaterThan(before);
  }, 15_000);

  it("keeps the language being read when the note is read again and its text can't be, as when the connection drops", async () => {
    let down = false;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { asked, elsewhere } = server({ view: "en", text: () => (down ? json(503, { error: "" }) : json(200, { markdown: english })) });
    renderApp(`/notes${ARTICLE}`, client);
    await screen.findByText("Schiller was a poet.");

    // The device's copy says another time for the same version.
    down = true;
    elsewhere.writes++;
    await act(() => client.invalidateQueries({ queryKey: ["note", ARTICLE] }));

    await waitFor(() => expect(asked.text).toEqual(["en", "en"]));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.getByText("Schiller was a poet.")).toBeInTheDocument();
    expect(screen.queryByText("Schiller war ein Dichter.")).toBeNull();
  });

  it("says nothing of newer languages where Wikipedia has none", async () => {
    server({ newer: [], gained: [] });
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await within(region).findByText("as of 3 Dec 2026", { exact: false });

    expect(region).not.toHaveTextContent("Newer on Wikipedia");
    expect(within(region).queryByRole("button", { name: "Update" })).toBeNull();
  });

  it("writes a note about it beside the article, the next free name, and opens it in Write mode", async () => {
    const { puts } = server({ taken: ["/Wiki/People/About Friedrich Schiller.md", "/Wiki/People/About Friedrich Schiller 2.md"] });
    const router = renderApp(`/notes${ARTICLE}`);
    const region = await bar();

    await userEvent.click(within(region).getByRole("button", { name: "Write about this" }));

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ path: "/Wiki/People/About Friedrich Schiller 3.md", content: "# About [Friedrich Schiller](/People/Friedrich%20Schiller.md)\n" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Wiki/People/About%20Friedrich%20Schiller%203.md"));
    await waitFor(() => expect(useEditor.getState().mode).toBe("write"));
  });

  it("says in one line that it isn't edited here when she types into it, and offers to write about it", async () => {
    server();
    renderApp(`/notes${ARTICLE}`);
    await bar();
    await screen.findByText("Schiller war ein Dichter.");

    await userEvent.keyboard("a");

    const hint = await screen.findByText("Wikipedia articles aren't edited here.");
    expect(hint.closest("[role=status]")).not.toBeNull();
    expect(within(hint.closest("[role=status]") as HTMLElement).getByRole("button", { name: "Write about this" })).toBeInTheDocument();
  });

  it("offline shows what it knows, with Update and the language switch off for want of a connection", async () => {
    server();
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await within(region).findByRole("button", { name: "Update" });

    act(() => useOfflineMode.setState({ offline: true }));

    expect(within(region).queryByRole("button", { name: /^Language shown/ })).toBeNull();
    expect(region).toHaveTextContent("German");
    expect(within(region).getByRole("button", { name: "Update" })).toBeDisabled();
    expect(region).toHaveTextContent("Needs a connection");
    expect(region).toHaveTextContent("as of 3 Dec 2026");
  });

  it("leaves the bar out in zen mode and keeps one quiet attribution line at the article's end", async () => {
    server();
    renderApp(`/notes${ARTICLE}`);
    await bar();
    await screen.findByText("Schiller war ein Dichter.");

    await userEvent.click(within(screen.getByRole("group", { name: "This note" })).getByRole("button", { name: "Zen mode" }));

    const zen = await screen.findByRole("dialog", { name: "Zen mode" });
    expect(within(zen).queryByRole("region", { name: "Wikipedia article" })).toBeNull();
    const line = await within(zen).findByText(/From Wikipedia, “Friedrich Schiller”, CC BY-SA 4\.0/);
    expect(line).toHaveTextContent("From Wikipedia, “Friedrich Schiller”, CC BY-SA 4.0 · original");
    const original = within(line).getByRole("link", { name: "original" });
    expect(original).toHaveAttribute("href", "https://de.wikipedia.org/wiki/Friedrich_Schiller");
    expect(original).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("shows no bar on her own note in the vault, which she writes as any other", async () => {
    const { asked } = server();
    renderApp(`/notes${MINE}`);
    await screen.findByRole("heading", { name: "Mine" });

    await waitFor(() => expect(screen.getByRole("button", { name: "Write" })).toBeEnabled());
    expect(screen.queryByRole("region", { name: "Wikipedia article" })).toBeNull();
    expect(asked.state).toBe(0);
  });

  it("keeps saying the stored language while the chosen one's text comes in", async () => {
    let answer: (r: Response) => void = () => {};
    server({ text: () => new Promise<Response>((resolve) => (answer = resolve)) });
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await screen.findByText("Schiller war ein Dichter.");

    await choose(region, "English");

    expect(screen.getByText("Schiller war ein Dichter.")).toBeInTheDocument();
    expect(region).toHaveTextContent("as of 3 Dec 2026");
    expect(within(region).getByRole("link", { name: "Open on Wikipedia" })).toHaveAttribute("href", "https://de.wikipedia.org/wiki/Friedrich_Schiller");
    act(() => answer(json(200, { markdown: english })));
    expect(await screen.findByText("Schiller was a poet.")).toBeInTheDocument();
    expect(region).toHaveTextContent("as of 1 Dec 2026");
  });

  it("says why another language's text didn't come, and keeps the stored one", async () => {
    server({ text: () => json(404, { error: "/Wiki/People/Friedrich Schiller.md has no text in en." }) });
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    await screen.findByText("Schiller war ein Dichter.");

    await choose(region, "English");

    expect(await within(region).findByRole("alert")).toHaveTextContent("has no text in en.");
    expect(switcher(region)).toHaveAccessibleName("Language shown: German");
    expect(screen.getByText("Schiller war ein Dichter.")).toBeInTheDocument();
  });

  it("names the languages in the app's language, and again when it changes", async () => {
    server();
    renderApp(`/notes${ARTICLE}`);
    const region = await bar();
    expect(switcher(region)).toHaveTextContent("German");

    await act(() => applyLanguage("de"));

    expect(await within(region).findByRole("button", { name: "Angezeigte Sprache: Deutsch" })).toHaveTextContent("Deutsch");
  });

  it("offers no Duplicate of an article: a copy without its source could leave the vault", async () => {
    server();
    renderApp(`/notes${ARTICLE}`);
    await bar();

    await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
    await screen.findByRole("menuitem", { name: "Rename or move…" });

    expect(screen.queryByRole("menuitem", { name: "Duplicate" })).toBeNull();
  });

  it("still says what else holds an article, such as her read-only mark, where its bar doesn't", async () => {
    server({ marks: { readOnlyMine: true } });
    renderApp(`/notes${ARTICLE}`);
    await bar();

    expect(await screen.findByText("Read-only, by you")).toBeInTheDocument();
    expect(screen.queryByText("Wikipedia articles aren't edited here.")).toBeNull();
  });
});

describe("the name of a note about an article", () => {
  it("is About and the article's name, then numbered as copies are, cut to fit", () => {
    expect(aboutPath(ARTICLE, 1)).toBe("/Wiki/People/About Friedrich Schiller.md");
    expect(aboutPath(ARTICLE, 2)).toBe("/Wiki/People/About Friedrich Schiller 2.md");
    const long = aboutPath(`/Wiki/${"x".repeat(120)}.md`, 12);
    expect(long.slice("/Wiki/".length, -".md".length)).toHaveLength(100);
    expect(long.endsWith("x 12.md")).toBe(true);
  });
});
