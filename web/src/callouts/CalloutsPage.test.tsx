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
});

const callout = (path: string, line: number, type: string, title: string, extra: Partial<CalloutItem> = {}): CalloutItem => ({
  path,
  line,
  type,
  fold: "",
  title,
  writer: null,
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
    "GET /api/calendar/whats-on": () => json(200, { items: [], count: 0, overdue: false, vaults: [], couldntRead: 0, couldntReadVaults: [] }),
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
  return { asked, last: () => asked.at(-1)! };
}

const page = () => screen.findByRole("dialog", { name: "Me" });
const rows = () => within(screen.getByRole("list", { name: "Callouts" })).getAllByRole("listitem");
const pill = (name: RegExp) => within(screen.getByRole("group", { name: "Types" })).getByRole("button", { name });
const status = (name: string) => within(screen.getByRole("group", { name: "Status" })).getByRole("button", { name });

describe("Callouts", () => {
  it("opens on the open questions the first time, with a pill and count for every type", async () => {
    const { last } = api();
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toHaveTextContent("question");
    expect(rows()[0]).toHaveTextContent("Why didn't the liquid evaporate?");
    expect(rows()[0]).toHaveTextContent("Can · Work/Grill");
    expect(last().getAll("type")).toEqual(["question"]);
    expect(last().get("state")).toBe("open");
    expect(pill(/^question 2$/)).toHaveAttribute("aria-pressed", "true");
    expect(pill(/^tip 1$/)).toHaveAttribute("aria-pressed", "false");
    expect(status("Not answered")).toHaveAttribute("aria-pressed", "true");
  });

  it("several types at once; the status only while question is on", async () => {
    const { last } = api();
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(1));

    await userEvent.click(pill(/^tip/));
    await waitFor(() => expect(last().getAll("type")).toEqual(["question", "tip"]));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[1]).toHaveTextContent("Water in the morning");
    // Another user's note says whose it is.
    expect(rows()[1]).toHaveTextContent("Alice");

    await userEvent.click(pill(/^question/));
    await waitFor(() => expect(last().getAll("type")).toEqual(["tip"]));
    expect(screen.queryByRole("group", { name: "Status" })).not.toBeInTheDocument();
  });

  it("answered and both", async () => {
    const { last } = api();
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(1));

    await userEvent.click(status("Answered"));
    await waitFor(() => expect(last().get("state")).toBe("answered"));
    await waitFor(() => expect(rows()[0]).toHaveTextContent("Which wood?"));
    await userEvent.click(status("Both"));
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it("keeps the choice on this device", async () => {
    api();
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(1));
    await userEvent.click(pill(/^tip/));
    await userEvent.click(status("Both"));
    expect(JSON.parse(localStorage.getItem("kumbu.callouts")!)).toEqual({ types: ["question", "tip"], state: "all" });
    cleanup();

    const { last } = api();
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(last().getAll("type")).toEqual(["question", "tip"]));
    expect(last().get("state")).toBe("all");
  });

  it("a type chosen that no longer occurs keeps its pill", async () => {
    localStorage.setItem("kumbu.callouts", JSON.stringify({ types: ["todo"], state: "open" }));
    api();
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(pill(/^todo 0$/)).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByText("Nothing matches that.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show every type" }));
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it("a tap opens the note at the callout's line", async () => {
    api();
    const router = renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(rows()).toHaveLength(1));

    await userEvent.click(within(rows()[0]).getByRole("link"));

    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Grill/Can.md"));
    expect(router.state.location.state).toEqual({ line: 12 });
  });

  it("no open question: says so and offers the answered ones and every type", async () => {
    api([done, tip]);
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(screen.getByText("No open questions.")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Show answered" }));
    await waitFor(() => expect(rows()[0]).toHaveTextContent("Which wood?"));
  });

  it("nothing at all: says how a callout is written", async () => {
    api([]);
    renderApp("/me/callouts");
    await page();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Write > [!question] … in a note, and it shows up here."));
    expect(screen.queryByRole("group", { name: "Types" })).toBeInTheDocument();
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
    await waitFor(() => expect(rows()).toHaveLength(1));

    act(() => useOfflineMode.setState({ offline: true }));

    expect(await screen.findByText("Callouts need a connection. They're back when you are.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Callouts" })).not.toBeInTheDocument();
  });
});
