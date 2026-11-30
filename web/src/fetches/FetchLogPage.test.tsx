// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import { timeText } from "../components/Sheet";
import { useDiscreet } from "../discreet/state";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { FakeSocket } from "../test/socket";

type FetchLogView = components["schemas"]["FetchLogView"];

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(min-width: 64rem)",
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
  useDiscreet.getState().reset();
  localStorage.clear();
  sessionStorage.clear();
});

const AT = "2026-11-30T09:15:00Z";
const EARLIER = "2026-11-29T17:40:00Z";

const everyone: FetchLogView = {
  days: 7,
  summary: [
    {
      count: 112,
      person: "Ada",
      app: "Claude Code",
      source: "/Work/Sources/grafana.md",
      last: AT,
    },
    { count: 3, person: "deleted user", app: "-", source: null, last: EARLIER },
  ],
  entries: [
    {
      at: AT,
      person: "Ada",
      app: "Claude Code",
      source: "/Work/Sources/grafana.md",
      host: "grafana.example.com",
      path: "/api/dashboards",
      target: "/Work/Data/dashboards.json",
      status: "200",
      bytes: 4300,
      durationMs: 120,
      contentType: "application/json",
      sniffed: null,
      tries: 1,
    },
    {
      at: EARLIER,
      person: "deleted user",
      app: "-",
      source: null,
      host: "data.example.org",
      path: "/stats.csv",
      target: null,
      status: "not_allowed",
      bytes: 0,
      durationMs: 0,
      contentType: null,
      sniffed: null,
      tries: 1,
    },
  ],
};

/** What a member gets: the server leaves only her own entries in. */
const own: FetchLogView = {
  days: 7,
  summary: [everyone.summary[0]],
  entries: [everyone.entries[0]],
};

type Handlers = Parameters<typeof fakeApi>[0];

function api(log: (days: string | null) => FetchLogView | Response, extra: Handlers = {}, { curl = true, level = "owner" } = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, curlEnabled: curl }),
    "GET /api/vaults": () =>
      json(200, [
        {
          name: "Work",
          notes: 4,
          embeddings: "internal",
          canWrite: true,
          level,
        },
      ]),
    "POST /api/ws-ticket": () => json(200, { ticket: "t1", expiresAt: "2026-11-30T10:00:30Z" }),
    "GET /api/calendar/whats-on": () =>
      json(200, {
        items: [],
        count: 0,
        overdue: false,
        vaults: [],
        couldntRead: 0,
        couldntReadVaults: [],
      }),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/fetches": (r) => {
      const answer = log(new URL(r.url).searchParams.get("days"));
      return answer instanceof Response ? answer : json(200, answer);
    },
    "GET /api/vaults/*": (r) => {
      const [, , , name, what] = new URL(r.url).pathname.split("/").map(decodeURIComponent);
      if (what === "publications") return json(200, { publications: [], unpublishable: [] });
      return json(200, {
        damaged: 0,
        root: {
          name,
          path: `/${name}`,
          folders: [],
          notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10 }],
        },
      });
    },
    "GET /api/notes/*": (r) =>
      json(200, {
        path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)),
        content: "Text.",
        version: "v1",
        lastWriter: "Ada",
        lastWriteAt: AT,
      }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    ...extra,
  });
}

const page = () => screen.findByRole("dialog", { name: "Fetch log" });
const table = (name: string) => screen.findByRole("table", { name });
const headers = (t: HTMLElement) =>
  within(t)
    .getAllByRole("columnheader")
    .map((h) => h.textContent);
const bodyRows = (t: HTMLElement) => within(t).getAllByRole("row").slice(1);
const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole("cell")
    .map((c) => c.textContent);
const clock = (iso: string) =>
  `${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;

describe("the vault's fetch log", () => {
  it("offers the period as a radio group, 7 days at first, and asks again for another", async () => {
    const asked: (string | null)[] = [];
    api((days) => (asked.push(days), { ...everyone, days: Number(days) }));
    renderApp("/fetches/Work");
    await page();
    const period = screen.getByRole("radiogroup", { name: "Period" });
    expect(
      within(period)
        .getAllByRole("radio")
        .map((r) => (r as HTMLInputElement).labels?.[0].textContent),
    ).toEqual(["1 day", "7 days", "90 days"]);
    expect(within(period).getByRole("radio", { name: "7 days" })).toBeChecked();
    await table("Fetches by person, app and source");
    expect(asked).toEqual(["7"]);

    await userEvent.click(within(period).getByRole("radio", { name: "90 days" }));
    expect(within(period).getByRole("radio", { name: "90 days" })).toBeChecked();
    await waitFor(() => expect(asked).toEqual(["7", "90"]));
  });

  it("the summary as a table: fetches per person, app and source", async () => {
    api(() => everyone);
    renderApp("/fetches/Work");
    const summary = await table("Fetches by person, app and source");
    expect(headers(summary)).toEqual(["Fetches", "Person", "App", "Source", "Last"]);
    const [ada, deleted] = bodyRows(summary);
    expect(cells(ada).slice(0, 4)).toEqual(["112", "Ada", "Claude Code", "/Work/Sources/grafana.md"]);
    expect(within(ada).getAllByRole("cell")[4]).toHaveTextContent(clock(AT));
    // A redacted entry shows as the server names it; a URL given as it is has no source.
    expect(cells(deleted).slice(0, 4)).toEqual(["3", "deleted user", "-", "URL given as it is"]);
  });

  it("lists the fetches as a table, newest first, with the full time for screen readers", async () => {
    api(() => everyone);
    renderApp("/fetches/Work");
    const list = await table("Fetches, newest first");
    expect(headers(list)).toEqual(["Time", "Person", "App", "Source", "Status", "Size", "Target"]);
    const [first, second] = bodyRows(list);
    expect(within(first).getByRole("rowheader")).toHaveTextContent(clock(AT));
    expect(within(first).getByText(timeText(AT))).toHaveClass("sr-only");
    expect(cells(first)).toEqual(["Ada", "Claude Code", "/Work/Sources/grafana.md", "200", "4.2 KB", "/Work/Data/dashboards.json"]);
    // Without a source, the URL's host and path; without a target, none.
    expect(cells(second)).toEqual(["deleted user", "-", "data.example.org/stats.csv", "not_allowed", "0 B", "—none"]);
    expect(within(second).getByText("none")).toHaveClass("sr-only");
  });

  it("shows a member's answer as it comes: only her own fetches", async () => {
    api(() => own, {}, { level: "write" });
    renderApp("/fetches/Work");
    const summary = await table("Fetches by person, app and source");
    expect(bodyRows(summary).map((r) => cells(r)[1])).toEqual(["Ada"]);
    const list = await table("Fetches, newest first");
    expect(bodyRows(list)).toHaveLength(1);
    expect(screen.queryByText("deleted user")).not.toBeInTheDocument();
  });

  it("says when there were none in the period", async () => {
    api((days) => ({ days: Number(days), summary: [], entries: [] }));
    renderApp("/fetches/Work");
    expect(await screen.findByText("No fetches in the last 7 days.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "1 day" }));
    expect(await screen.findByText("No fetches in the last day.")).toBeInTheDocument();
  });

  it("shows older fetches past the newest 200, a page at a time", async () => {
    const many = Array.from({ length: 200 }, () => everyone.entries[0]);
    const asked: (string | null)[] = [];
    api(
      () => ({
        days: 7,
        summary: [{ ...everyone.summary[0], count: 201 }],
        entries: many,
        next: "c1",
      }),
      {
        "GET /api/vaults/Work/fetches": (r) => {
          const before = new URL(r.url).searchParams.get("before");
          asked.push(before);
          return json(
            200,
            before === "c1"
              ? {
                  days: 7,
                  summary: [],
                  entries: [everyone.entries[1]],
                  next: null,
                }
              : {
                  days: 7,
                  summary: everyone.summary,
                  entries: many,
                  next: "c1",
                },
          );
        },
      },
    );
    renderApp("/fetches/Work");
    const list = await table("Fetches, newest first");
    expect(bodyRows(list)).toHaveLength(200);
    await userEvent.click(screen.getByRole("button", { name: "Show older fetches" }));
    await waitFor(() => expect(bodyRows(list)).toHaveLength(201));
    expect(asked).toEqual([null, "c1"]);
    expect(screen.queryByRole("button", { name: "Show older fetches" })).not.toBeInTheDocument();
  });

  it("shows refusals counted in one entry with their number", async () => {
    api(() => ({
      ...everyone,
      entries: [{ ...everyone.entries[1], tries: 37 }],
    }));
    renderApp("/fetches/Work");
    const list = await table("Fetches, newest first");
    expect(cells(bodyRows(list)[0])[3]).toBe("not_allowed ×37");
  });

  it("says what the server refuses", async () => {
    api(() => json(404, { error: "You have no vault named 'Work'." }));
    renderApp("/fetches/Work");
    expect(await screen.findByText("You have no vault named 'Work'.")).toBeInTheDocument();
  });
});

describe("Fetches of my apps", () => {
  it("lists her own fetches of every vault and none", async () => {
    api(() => everyone, { "GET /api/account/fetches": () => json(200, own) });
    renderApp("/fetches");
    expect(await screen.findByRole("dialog", { name: "Fetches of my apps" })).toBeInTheDocument();
    const list = await table("Fetches, newest first");
    expect(bodyRows(list)).toHaveLength(1);
  });
});

describe("the vault's menu", () => {
  it('offers "Fetch log…" where the server fetches, to every member, and opens the window', async () => {
    api(() => own, {}, { level: "write" });
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Work" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Fetch log…" }));
    await page();
    expect(router.state.location.pathname).toBe("/fetches/Work");
    expect(await table("Fetches, newest first")).toBeInTheDocument();
  });

  it("offers no fetch log where the server doesn't fetch", async () => {
    api(() => everyone, {}, { curl: false });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Work" }));
    expect(await screen.findByRole("menuitem", { name: "Export as ZIP…" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Fetch log…" })).not.toBeInTheDocument();
  });
});
