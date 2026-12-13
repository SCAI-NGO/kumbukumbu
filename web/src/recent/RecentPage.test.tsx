// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDiscreet } from "../discreet/state";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, navigateAway, renderApp, user } from "../test/app";
import { FakeSocket } from "../test/socket";
import type { RecentItem, RecentView } from "./api";
import { timeGroup } from "./rows";

// Midday on a fixed day (only Date is faked, timers run as ever): the rows, minutes apart, fall under one time header whenever the
// tests run (shortly after midnight they split between Today and Yesterday, and change places).
vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 4, 12, 0) });

beforeEach(() => {
  vi.useFakeTimers({ now: noon, toFake: ["Date"] });
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
  useDiscreet.getState().reset();
  localStorage.clear();
  sessionStorage.clear();
});

// Every test at noon: run in the hours after midnight, a row of three hours ago would be yesterday's, under a header of
// its own, and the rows in another order.
const noon = new Date(2026, 11, 4, 12, 0).getTime();
const minutesAgo = (minutes: number) => new Date(noon - minutes * 60_000).toISOString();

/** A row as the server answers it, for a path from the root (`/Work/Pump/Certificate.md`). */
function item(path: string, extra: Partial<RecentItem> = {}): RecentItem {
  const segments = path.split("/").slice(1);
  const name = segments.at(-1)!;
  return {
    path,
    vault: segments[0],
    title: name.replace(/\.md$/, ""),
    folder: segments.slice(0, -1).join("/"),
    kind: "note",
    flag: null,
    writer: "Bob",
    writerKind: "user",
    writtenAt: minutesAgo(10),
    ...extra,
  };
}

const certificate = item("/Work/Pump/Certificate.md", { flag: "red" });
const sketch = item("/Work/Pump/sketch.png", { kind: "image", title: "sketch.png", writer: "alice", writerKind: "self", writtenAt: minutesAgo(30) });
const garden = item("/Home/Garden.md", { writer: "liz", writerKind: "agent", writtenAt: minutesAgo(180) });

const vault = (name: string) => ({ name, notes: 4, embeddings: "internal", canWrite: true, level: "owner" });

/**
 * Recent changes answers `answer` for each request, which `asked` records as its query. `shown` names the discreet
 * vaults the session shows at the time of each read; while there are some, the session says shown.
 */
function api(answer: (query: URLSearchParams) => RecentView, vaults = ["Home", "Skills", "Work"], shown: () => string[] = () => []) {
  const asked: URLSearchParams[] = [];
  const fetch = fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, discreet: { revealed: shown().length > 0, until: null } }),
    "GET /api/vaults": () => json(200, vaults.map((name) => ({ ...vault(name), discreet: shown().includes(name) }))),
    "GET /api/calendar/whats-on": () => json(200, { items: [], count: 0, overdue: false, vaults: [], couldntRead: 0, couldntReadVaults: [], today: "2026-11-13" }),
    "GET /api/recent": (r) => {
      const query = new URL(r.url).searchParams;
      asked.push(query);
      return json(200, answer(query));
    },
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/*": (r) => {
      const [, , , name, what] = new URL(r.url).pathname.split("/").map(decodeURIComponent);
      if (what === "publications") return json(200, { publications: [], unpublishable: [] });
      return json(200, { damaged: 0, root: { name, path: `/${name}`, folders: [], notes: [] } });
    },
    "GET /api/notes/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "Text.", version: "v1", lastWriter: "Bob", lastWriteAt: minutesAgo(10) }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/files/*": () => new Response(new Blob(["png"], { type: "image/png" }), { status: 200 }),
  });
  return { asked, fetch, last: () => asked.at(-1)! };
}

const view = (items: RecentItem[], extra: Partial<RecentView> = {}): RecentView => ({ items, more: false, vaults: ["Home", "Skills", "Work"], ...extra });

const page = () => screen.findByRole("dialog", { name: "Recent changes" });
const rows = () => [...screen.getByRole("region", { name: "Changes" }).querySelectorAll<HTMLElement>("li[data-row]")];
const chip = (name: string) => within(screen.getByRole("group", { name: "Vaults" })).getByRole("button", { name });
const field = () => screen.getByRole("searchbox", { name: "Search changes" });
const flags = () => screen.getByRole("group", { name: "Find by flag" });
const open = (row: HTMLElement) => userEvent.click(within(row).getByRole("button", { name: "Open" }));

describe("timeGroup", () => {
  const now = new Date(2026, 11, 4, 15, 0);
  const at = (days: number, hours = 0) => new Date(now.getTime() - days * 86_400_000 - hours * 3_600_000).toISOString();
  it("Today and Yesterday by the calendar, then the last week, the last month and older", () => {
    expect(timeGroup(at(0, 14), now)).toBe("Today");
    expect(timeGroup(at(0, 16), now)).toBe("Yesterday");
    expect(timeGroup(at(1, 14), now)).toBe("Yesterday");
    expect(timeGroup(at(1, 16), now)).toBe("Last week");
    expect(timeGroup(at(6), now)).toBe("Last week");
    expect(timeGroup(at(8), now)).toBe("Last month");
    expect(timeGroup(at(31), now)).toBe("Older");
  });
});

describe("Recent changes", () => {
  it("rows newest first with where, who and when, the flag and the vault as a chip, under time headers", async () => {
    const old = item("/Home/Old.md", { writtenAt: minutesAgo(60 * 24 * 40) });
    api(() => view([certificate, sketch, garden, old]));
    renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(4));
    const [first, second, third] = rows();
    expect(first).toHaveAccessibleName("Certificate");
    expect(within(first).getByRole("img", { name: "Red flag" })).toBeInTheDocument();
    expect(first).toHaveTextContent("Work/Pump · Bob · 10 minutes ago");
    expect(within(first).getByText("Work")).toBeInTheDocument();
    expect(second).toHaveTextContent("sketch.png");
    expect(second).toHaveTextContent("You · 30 minutes ago");
    expect(third).toHaveTextContent("Garden");
    expect(third).toHaveTextContent("Agent liz · 3 hours ago");
    expect(within(screen.getByRole("group", { name: "Older" })).getByRole("listitem", { name: "Old" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Older" })).toHaveClass("font-mono");
    // Our fields stay ours.
    expect(document.body).not.toHaveTextContent(/writerKind|writtenAt|self/);
  });

  it("marks an article with its source's W, and her own note not", async () => {
    api(() => view([item("/Work/Friedrich Schiller.md", { external: "wikipedia" }), certificate]));
    renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(2));
    const [article, mine] = rows();
    expect(within(article).getByRole("img", { name: "Wikipedia article" })).toHaveTextContent("W");
    expect(within(mine).queryByRole("img", { name: "Wikipedia article" })).toBeNull();
  });

  it("All vaults first, chosen; one vault at a time, the others switched off", async () => {
    const { last } = api((q) => view([certificate, sketch, garden].filter((i) => !q.getAll("skip").includes(i.vault))));
    renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(within(screen.getByRole("group", { name: "Vaults" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["All vaults", "Home", "Skills", "Work"]);
    expect(chip("All vaults")).toHaveAttribute("aria-pressed", "true");
    for (const name of ["Home", "Skills", "Work"]) expect(chip(name)).toHaveAttribute("aria-pressed", "false");
    expect(last().getAll("skip")).toEqual([]);

    await userEvent.click(chip("Home"));
    expect(chip("Home")).toHaveAttribute("aria-pressed", "true");
    expect(chip("All vaults")).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(last().getAll("skip")).toEqual(["Skills", "Work"]));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toHaveTextContent("Garden");

    await userEvent.click(chip("Work"));
    await waitFor(() => expect(last().getAll("skip")).toEqual(["Home", "Skills"]));
    expect(chip("Home")).toHaveAttribute("aria-pressed", "false");

    // Pressed again, a vault lets go: All vaults again.
    await userEvent.click(chip("Work"));
    expect(chip("All vaults")).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(last().getAll("skip")).toEqual([]));
    await waitFor(() => expect(rows()).toHaveLength(3));
  });

  it("words and the flag swatches narrow it; a second click or Clear lets the flag go", async () => {
    const { last } = api((q) => {
      const words = (q.get("words") ?? "").toLowerCase().split(" ").filter(Boolean);
      const flag = q.get("flag");
      return view([certificate, sketch, garden].filter((i) => words.every((w) => `${i.folder}/${i.title}`.toLowerCase().includes(w)) && (!flag || i.flag === flag)));
    });
    renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(3));

    await userEvent.type(field(), "work pump");
    await waitFor(() => expect(last().get("words")).toBe("work pump"));
    await waitFor(() => expect(rows()).toHaveLength(2));

    expect(within(flags()).queryByRole("button", { name: "No flag" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
    await userEvent.click(within(flags()).getByRole("button", { name: "Red flag" }));
    expect(within(flags()).getByRole("button", { name: "Red flag" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(last().get("flag")).toBe("red"));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toHaveTextContent("Certificate");

    await userEvent.click(within(flags()).getByRole("button", { name: "Red flag" }));
    await waitFor(() => expect(last().get("flag")).toBeNull());
    await userEvent.click(within(flags()).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(last().get("flag")).toBe("done"));
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(last().get("flag")).toBeNull());
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();

    await userEvent.clear(field());
    await userEvent.type(field(), "nothing");
    expect(await screen.findByText("No changes match “nothing”.")).toBeInTheDocument();
  });

  it("opens with the focus in the field", async () => {
    api(() => view([certificate]));
    renderApp("/recent");
    await page();
    await waitFor(() => expect(field()).toHaveFocus());
  });

  it("asks for the 500 newest and pages through them 50 at a time", async () => {
    const many = Array.from({ length: 120 }, (_, i) => item(`/Work/Note ${i + 1}.md`, { writtenAt: minutesAgo(i + 1) }));
    const { last } = api(() => view(many));
    renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(50));
    expect(last().get("limit")).toBe("500");
    expect(screen.getByText("1–50 of 120")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(rows()[0]).toHaveAccessibleName("Note 51");
  });

  it("Open on a row opens the note, and Enter on the row does too", async () => {
    api(() => view([certificate, sketch, garden]));
    const router = renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(3));
    await open(rows()[0]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Pump/Certificate.md"));
  });

  it("an image opens in the lightbox, which pages through the attachments listed", async () => {
    // Written last of all, so that the rows keep this order when the day's groups split them (shortly after midnight).
    const manual = item("/Home/manual.pdf", { kind: "pdf", title: "manual.pdf", writtenAt: minutesAgo(200) });
    api(() => view([certificate, sketch, garden, manual]));
    const router = renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(4));
    await open(rows()[1]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/view/Work/Pump/sketch.png"));
    expect(router.state.location.state).toEqual({ paths: ["/Work/Pump/sketch.png", "/Home/manual.pdf"] });
  });

  it("a skill's text file opens as the tree opens it, in the lightbox", async () => {
    const script = item("/Skills/pdf/run.py", { kind: "text", title: "run.py" });
    api(() => view([script]));
    const router = renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(1));
    await open(rows()[0]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/view/Skills/pdf/run.py"));
  });

  it("nothing of a hidden vault", async () => {
    // The server leaves a hidden discreet vault out, chips included: the page shows what it answers, nothing more.
    api(() => view([certificate, garden]), ["Home", "Skills", "Work"]);
    renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(within(screen.getByRole("group", { name: "Vaults" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["All vaults", "Home", "Skills", "Work"]);
    expect(document.body).not.toHaveTextContent("Tagebuch");
  });

  it("lets go of a vault the answer no longer lists", async () => {
    let listed = ["Home", "Skills", "Work"];
    const { last } = api(() => view([certificate, sketch], { vaults: listed }));
    renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(2));
    await userEvent.click(chip("Home"));
    await waitFor(() => expect(last().getAll("skip")).toEqual(["Skills", "Work"]));

    listed = ["Skills", "Work"];
    await userEvent.type(field(), "report");
    await waitFor(() => expect(within(screen.getByRole("group", { name: "Vaults" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["All vaults", "Skills", "Work"]));
    await waitFor(() => expect(last().getAll("skip")).toEqual([]));
    expect(chip("All vaults")).toHaveAttribute("aria-pressed", "true");
  });

  it("hiding the discreet vaults clears the filters, which may name one", async () => {
    for (const change of [
      () => useDiscreet.setState({ revealed: false }),
      () => useDiscreet.setState({ names: new Set() }),
      // Marked discreet in another session: the vault leaves the list and joins those gone.
      () => useDiscreet.setState({ gone: new Set(["Work"]) }),
    ]) {
      const { last } = api(() => view([certificate, sketch, garden]), ["Home", "Skills", "Work"], () => ["Home"]);
      renderApp("/recent");
      await page();
      await waitFor(() => expect(useDiscreet.getState()).toMatchObject({ revealed: true, names: new Set(["Home"]) }));
      await waitFor(() => expect(rows()).toHaveLength(3));
      await userEvent.click(chip("Home"));
      await userEvent.type(field(), "Home");
      await userEvent.click(within(flags()).getByRole("button", { name: "Red flag" }));
      await waitFor(() => expect(last().get("words")).toBe("Home"));

      act(change);
      expect(field()).toHaveValue("");
      await waitFor(() => expect(chip("All vaults")).toHaveAttribute("aria-pressed", "true"));
      await waitFor(() => expect([last().getAll("skip"), last().get("words"), last().get("flag")]).toEqual([[], null, null]));
      cleanup();
      useDiscreet.getState().reset();
      useDiscreet.setState({ gone: new Set() });
    }
  });

  it("the discreet vaults' names coming after the words were typed leave the filters be", async () => {
    // After a reload the session and the vault list may answer after something was typed: what they bring hides nothing.
    let shown: string[] = [];
    const { last } = api(() => view([certificate, sketch, garden]), ["Home", "Skills", "Work"], () => shown);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp("/recent", queryClient);
    await page();
    await waitFor(() => expect(rows()).toHaveLength(3));
    await userEvent.click(chip("Work"));
    await userEvent.type(field(), "Pump");
    await waitFor(() => expect([last().get("words"), last().getAll("skip")]).toEqual(["Pump", ["Home", "Skills"]]));

    shown = ["Home"];
    await act(() => queryClient.invalidateQueries({ queryKey: ["session"] }));
    await act(() => queryClient.invalidateQueries({ queryKey: ["vaults"] }));
    await waitFor(() => expect(useDiscreet.getState()).toMatchObject({ revealed: true, names: new Set(["Home"]) }));
    expect(field()).toHaveValue("Pump");
    expect(chip("Work")).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect([last().get("words"), last().getAll("skip")]).toEqual(["Pump", ["Home", "Skills"]]));
  });

  it("hiding the discreet vaults shows nothing kept from before, not for a moment, under any filter", async () => {
    let hidden = false;
    const diary = item("/Tagebuch/Brief.md");
    api(
      () => (hidden ? view([certificate], { vaults: ["Work"] }) : view([diary, certificate], { vaults: ["Tagebuch", "Work"] })),
      ["Tagebuch", "Work"],
      () => (hidden ? [] : ["Tagebuch"]),
    );
    renderApp("/recent");
    await page();
    await waitFor(() => expect(useDiscreet.getState()).toMatchObject({ revealed: true, names: new Set(["Tagebuch"]) }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    await userEvent.click(chip("Work"));
    await waitFor(() => expect(chip("Work")).toHaveAttribute("aria-pressed", "true"));
    hidden = true;
    // The filters start again, and the rows the page had without them are not shown again while it asks.
    act(() => useDiscreet.setState({ revealed: false, names: new Set() }));
    // In the window: the vault list behind it is not the page's to empty here.
    const dialog = screen.getByRole("dialog", { name: "Recent changes" });
    expect(dialog).not.toHaveTextContent("Tagebuch");
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(dialog).not.toHaveTextContent("Tagebuch");
  });

  it("Nothing changed here lately.", async () => {
    api(() => view([]));
    renderApp("/recent");
    await page();
    expect(await screen.findByText("Nothing changed here lately.")).toBeInTheDocument();
  });

  it("the route names no vault, and the address bar never carries a vault name", async () => {
    api(() => view([certificate, sketch, garden]));
    const router = renderApp("/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(3));
    await userEvent.click(chip("Home"));
    await userEvent.type(field(), "Work");
    await userEvent.click(within(flags()).getByRole("button", { name: "Red flag" }));
    const { pathname, search, hash, state } = router.state.location;
    expect(pathname + search + hash).toBe("/recent");
    expect(JSON.stringify([state, { ...localStorage }, { ...sessionStorage }])).not.toMatch(/Home|Work|Pump/);
  });

  it("opens as a light window over the note, and a click on the backdrop closes it", async () => {
    api(() => view([certificate]));
    const router = renderApp(["/notes/Work/A.md"]);
    await screen.findByText("Text.");
    await navigateAway(router, "/recent");
    const dialog = await page();
    expect(screen.queryByRole("heading", { level: 1, name: "Recent changes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Back to the notes" })).not.toBeInTheDocument();
    await userEvent.click(dialog.parentElement!.querySelector<HTMLElement>(":scope > [aria-hidden]")!);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/A.md"));
    expect(screen.queryByRole("dialog", { name: "Recent changes" })).not.toBeInTheDocument();
  });

  it("a note opened from it replaces the window, and Back shows the note before", async () => {
    api(() => view([certificate]));
    const router = renderApp(["/notes/Home/A.md"]);
    await screen.findByText("Text.");
    await navigateAway(router, "/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(1));
    await open(rows()[0]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Pump/Certificate.md"));
    expect(router.state.historyAction).toBe("REPLACE");
    expect(screen.queryByRole("dialog", { name: "Recent changes" })).not.toBeInTheDocument();
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/notes/Home/A.md");
    expect(screen.queryByRole("dialog", { name: "Recent changes" })).not.toBeInTheDocument();
  });

  it("an attachment opens in the lightbox, a full page, replacing the window", async () => {
    api(() => view([sketch]));
    const router = renderApp(["/notes/Home/A.md"]);
    await screen.findByText("Text.");
    await navigateAway(router, "/recent");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(1));
    await open(rows()[0]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/view/Work/Pump/sketch.png"));
    expect(router.state.historyAction).toBe("REPLACE");
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/notes/Home/A.md");
  });
});
