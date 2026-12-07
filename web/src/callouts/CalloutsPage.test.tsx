// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDiscreet } from "../discreet/state";
import { useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { FakeSocket } from "../test/socket";
import type { CalloutItem, CalloutsView } from "./api";
import { useSeen } from "./choice";

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
  useOfflineMode.setState({ offline: false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
  useDiscreet.getState().reset();
  useOfflineMode.setState({ offline: false });
  localStorage.clear();
  sessionStorage.clear();
  useSeen.setState({ seen: new Set() });
});

const callout = (path: string, line: number, type: string, title: string, extra: Partial<CalloutItem> = {}): CalloutItem => ({
  path,
  line,
  type,
  fold: "",
  title,
  writer: null,
  heading: null,
  mentionsYou: false,
  ...extra,
});

const why = callout("/Work/Grill/Can.md", 12, "question", "Why didn't the liquid evaporate?");
const done = callout("/Work/Grill/Can.md", 19, "question", "Which wood?", { fold: "-" });
const tip = callout("/Home/Garden.md", 4, "tip", "Water in the morning", { writer: "Alice" });
const all = [why, done, tip];

const vault = (name: string) => ({ name, notes: 4, embeddings: "internal", canWrite: true, level: "owner" });

/** The server's answer, filtered as `CalloutsApi` filters, from `rows`; `asked` records each query. */
function api(rows: CalloutItem[] = all, extra: Partial<CalloutsView> = {}) {
  const asked: URLSearchParams[] = [];
  const types: Record<string, number> = {};
  for (const r of rows) types[r.type] = (types[r.type] ?? 0) + 1;
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, discreet: { revealed: false, until: null } }),
    "GET /api/vaults": () => json(200, ["Home", "Skills", "Work"].map(vault)),
    "GET /api/calendar/whats-on": () => json(200, { items: [], count: 0, overdue: false, vaults: [], couldntRead: 0, couldntReadVaults: [], today: "2026-11-13" }),
    "GET /api/callouts": (r) => {
      const q = new URL(r.url).searchParams;
      asked.push(q);
      const chosen = q.getAll("type");
      const state = q.get("state") ?? "open";
      const kept = rows.filter(
        (c) => (chosen.length === 0 || chosen.includes(c.type)) && (c.type !== "question" || state === "all" || (state === "answered") === (c.fold === "-")),
      );
      return json(200, { callouts: kept, near: [], types, more: 0, ...extra } satisfies CalloutsView);
    },
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/*": (r) => {
      const [, , , name, what] = new URL(r.url).pathname.split("/").map(decodeURIComponent);
      if (what === "publications") return json(200, { publications: [], unpublishable: [] });
      return json(200, { damaged: 0, root: { name, path: `/${name}`, folders: [], notes: [] } });
    },
    "GET /api/notes/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "Text.", version: "v1", lastWriter: "Bob", lastWriteAt: new Date().toISOString() }),
    "GET /api/links/*": () => json(200, []),
  });
  // The Me window asks for the open ones for its count, whatever the page asks.
  return { asked, last: () => asked.at(-1)!, states: () => asked.map((q) => q.get("state")) };
}

const page = () => screen.findByRole("dialog", { name: "Me" });
const list = () => screen.getByRole("region", { name: "Callouts" });
const rows = () => within(list()).getAllByRole("listitem");
const row = (name: string) => within(list()).getByRole("listitem", { name });
const headings = () => within(list()).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const chip = (name: string) => within(within(list()).getByRole("group", { name: "Filters" })).getByRole("button", { name });

const conflict = callout("/Work/Plan (conflict Laptop 2026-10-27 10-15).md", 1, "warning", "Kumbu² conflict");
const discovery = callout("/Work/Research/Fish oil, 2026-11-20.md", 9, "inferred", "", { heading: "Fish oil may help Raynaud's" });
const answer = callout("/Work/Grill/Can.md", 14, "answer", "Because of the lid");

describe("Callouts", () => {
  it("is an inbox: what needs you, then what was discovered for you, then the rest for reference", async () => {
    const { last } = api([tip, why, conflict, discovery, answer]);
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(headings()).toEqual(["Needs you", "✦ Discovered for youconnections your notes imply but never state", "For reference"]);
    expect(within(within(list()).getByRole("group", { name: "Needs you" })).getAllByRole("listitem").map((r) => r.getAttribute("aria-label"))).toEqual([
      "Why didn't the liquid evaporate?",
      "Plan",
    ]);
    // Every type is asked for once: the types are chips on the page, open questions the server's.
    expect(last().getAll("type")).toEqual([]);
    expect(last().get("state")).toBe("open");

    // A conflict: the note it copies, where and when, Open both and Ask an agent….
    const plan = row("Plan");
    expect(plan).toHaveTextContent("Work · conflict copy 2026-10-27");
    expect(plan.querySelector(".text-danger")).not.toBeNull();
    expect(within(plan).getByRole("button", { name: "Open both" })).toBeInTheDocument();
    expect(within(plan).getByRole("button", { name: "Ask an agent…" })).toBeInTheDocument();

    // An open question: its pill and Ask an agent….
    const question = row("Why didn't the liquid evaporate?");
    expect(within(question).getByText("open")).toBeInTheDocument();
    expect(within(question).getByRole("button", { name: "Ask an agent…" })).toBeInTheDocument();
    expect(question).toHaveTextContent("Can · Work/Grill");

    // A discovery: its hypothesis's heading, the report it stands in, new until opened.
    const found = row("Fish oil may help Raynaud's");
    expect(found).toHaveTextContent("in Fish oil, 2026-11-20 · Work/Research");
    expect(within(found).getByText("new")).toBeInTheDocument();
    expect(within(found).getByRole("button", { name: "Open" })).toBeInTheDocument();

    // For reference: Open; another user's note says whose it is.
    expect(within(row("Water in the morning")).getByRole("button", { name: "Open" })).toBeInTheDocument();
    expect(row("Water in the morning")).toHaveTextContent("Alice");
  });

  it("the types are chips with their counts, neutral until chosen, and none at 0", async () => {
    api([tip, why, conflict, discovery]);
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(within(within(list()).getByRole("group", { name: "Filters" })).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Discovery 1",
      "Question 1",
      "Sync conflict 1",
      "Tip 1",
    ]);
    expect(chip("Question 1")).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(chip("Question 1"));
    expect(rows().map((r) => r.getAttribute("aria-label"))).toEqual(["Why didn't the liquid evaporate?"]);
    expect(screen.queryByRole("button", { name: /^Answer/ })).not.toBeInTheDocument();
  });

  it("Open only, on at first, leaves answered questions out; off, they are for reference; the choice is kept on this device", async () => {
    const { states } = api();
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(2));
    const only = screen.getByRole("button", { name: "Open only" });
    expect(only).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(only);
    await waitFor(() => expect(states()).toContain("all"));
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(within(within(list()).getByRole("group", { name: "For reference" })).getByRole("listitem", { name: "Which wood?" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("kumbu.callouts")!)).toEqual({ openOnly: false });
    cleanup();

    const again = api();
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(again.states()).toContain("all"));
    expect(screen.getByRole("button", { name: "Open only" })).toHaveAttribute("aria-pressed", "false");
  });

  it("a choice of the earlier filters starts with Open only", async () => {
    localStorage.setItem("kumbu.callouts", JSON.stringify({ types: ["todo"], state: "all" }));
    const { states } = api();
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Open only" })).toHaveAttribute("aria-pressed", "true");
    expect(states()).not.toContain("all");
  });

  it("a tap on the title opens the note at the callout's line", async () => {
    api();
    const router = renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(2));

    await userEvent.click(within(row("Why didn't the liquid evaporate?")).getByRole("link"));

    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Grill/Can.md"));
    expect(router.state.location.state).toEqual({ line: 12 });
  });

  it("Open both shows the note and its conflict copy side by side", async () => {
    api([conflict]);
    const router = renderApp("/me/callouts");
    await page();
    await userEvent.click(await within(await screen.findByRole("listitem", { name: "Plan" })).findByRole("button", { name: "Open both" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Plan.md"));
    expect(router.state.location.search).toBe(`?beside=Work/${encodeURIComponent("Plan (conflict Laptop 2026-10-27 10-15).md")}`);
  });

  it("Ask an agent… gives the request to copy into an agent", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    api([why]);
    renderApp("/me/callouts");
    await page();
    await userEvent.click(await within(await screen.findByRole("listitem", { name: "Why didn't the liquid evaporate?" })).findByRole("button", { name: "Ask an agent…" }));
    const dialog = screen.getByRole("dialog", { name: "Ask an agent" });
    expect(within(dialog).getByRole("textbox")).toHaveValue("Answer the open question in /Work/Grill/Can.md at line 12 with the answer-questions skill.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("Answer the open question in /Work/Grill/Can.md at line 12 with the answer-questions skill.");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Ask an agent" })).not.toBeInTheDocument());
  });

  it("the Me window counts what needs you and the new discoveries; a discovery opened is no longer new", async () => {
    api([why, conflict, discovery, tip]);
    const router = renderApp("/me/callouts");
    const nav = within(await page()).getByRole("navigation", { name: "Me" });
    await waitFor(() => expect(within(nav).getByRole("link", { name: /^Callouts/ })).toHaveTextContent("Callouts 2 · ✦1"));

    await userEvent.click(within(row("Fish oil may help Raynaud's")).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Research/Fish%20oil%2C%202026-11-20.md"));
    expect(router.state.location.state).toEqual({ line: 9 });
    // What is kept on the device names no note: a discreet vault's name must not reach it.
    expect(localStorage.getItem("kumbu.discoveries.seen")).not.toMatch(/Fish|Work|Research/);
    cleanup();

    api([why, conflict, discovery, tip]);
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(within(row("Fish oil may help Raynaud's")).queryByText("new")).not.toBeInTheDocument();
    expect(within(screen.getByRole("navigation", { name: "Me" })).getByRole("link", { name: /^Callouts/ })).toHaveTextContent(/^Callouts 2$/);
  });

  it("a comment that mentions you needs you until it is resolved; every other comment is for reference", async () => {
    const forYou = callout("/Work/Pump.md", 5, "comment", '"ran at 690 °C"', { mentionsYou: true, writer: "Alice" });
    const resolved = callout("/Work/Pump.md", 9, "comment", '"six hours"', { mentionsYou: true, fold: "-" });
    const other = callout("/Work/Pump.md", 12, "comment", "", {});
    api([forYou, resolved, other, tip]);
    const router = renderApp("/me/callouts");
    const nav = within(await page()).getByRole("navigation", { name: "Me" });
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(within(within(list()).getByRole("group", { name: "Needs you" })).getAllByRole("listitem").map((r) => r.getAttribute("aria-label"))).toEqual(['"ran at 690 °C"']);
    expect(within(within(list()).getByRole("group", { name: "For reference" })).getAllByRole("listitem").map((r) => r.getAttribute("aria-label"))).toEqual([
      '"six hours"',
      "Comment",
      "Water in the morning",
    ]);
    const mention = row('"ran at 690 °C"');
    expect(within(mention).getByText("Mentions you")).toBeInTheDocument();
    expect(mention).toHaveTextContent("Pump · Work · Alice");
    expect(chip("Comment 3")).toBeInTheDocument();
    await waitFor(() => expect(within(nav).getByRole("link", { name: /^Callouts/ })).toHaveTextContent(/^Callouts 1$/));

    await userEvent.click(within(mention).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Pump.md"));
    expect(router.state.location.state).toEqual({ line: 5 });
  });

  it("with nothing waiting, says so", async () => {
    api([]);
    renderApp("/me/callouts");
    await page();
    expect(await screen.findByText("Nothing waiting for you.")).toBeInTheDocument();
  });

  it("lists the lines that lack their '>' apart", async () => {
    api(all, { near: [callout("/Work/Inbox.md", 3, "question", "Lost its mark")] });
    renderApp("/me/callouts");
    await page();
    const near = await screen.findByRole("list", { name: "Not callouts" });
    expect(screen.getByRole("heading", { name: "These lines look like a callout but lack '>'" })).toBeInTheDocument();
    expect(near).toHaveTextContent("Lost its mark");
    expect(near).toHaveTextContent("Inbox · Work · line 3");
  });

  it("offline, says it needs a connection", async () => {
    api();
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(2));

    act(() => useOfflineMode.setState({ offline: true }));

    expect(await screen.findByText("Callouts need a connection. They're back when you are.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Callouts" })).not.toBeInTheDocument();
  });
});
