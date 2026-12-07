// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, renderApp, user } from "../../test/app";

const RATES = "/Work/Rates.md";
const SOURCE = "/Work/Sources/rates.md";
const table = (rows: string[]) =>
  ["# Rates", "", "<!-- kumbu:table", "source:", "  note: /Sources/rates.md", "  from: now-30d", "formulas:", '  Double: "Rate * 2"', "-->", "| Day | Rate | Double |", "| --- | --- | --- |", ...rows, ""].join("\n");
const content = table(["| 2026-11-30 | 1 | 2 |"]);
const noteView = (path: string, text: string, version = "v1") => ({ path, content: text, version, lastWriter: "ada", lastWriteAt: "2026-11-30T09:00:00Z" });
const view = (over: Record<string, unknown> = {}) => ({
  path: SOURCE,
  url: "https://rates.example.com/api/rates.csv?from={from}",
  host: "rates.example.com",
  target: null,
  changedBy: "Ada",
  byOther: false,
  site: { label: null, hosts: ["rates.example.com"], prefixes: [], headers: [], anyHost: false },
  problems: [],
  version: "s1",
  confirmed: false,
  bound: "https://rates.example.com/api/rates.csv?from=now-30d",
  ...over,
});

let saved: { content: string; version: string } | null;
let asked: { url: string; body?: unknown }[];

function api(sourceView: Record<string, unknown>, body = "Day;Rate\n2026-12-01;1.5\n2026-12-02;2\n", curl = true) {
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, curlEnabled: curl }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2 }]),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    [`GET /api/notes${RATES}`]: () => json(200, noteView(RATES, saved?.content ?? content, saved ? "v2" : "v1")),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/account/fetch-sources": (r) => {
      asked.push({ url: r.url });
      return json(200, sourceView);
    },
    "POST /api/account/fetch-sources/fetch": async (r) => {
      asked.push({ url: r.url, body: await r.json() });
      return new Response(body, { status: 200, headers: { "Content-Type": "application/octet-stream", "Kumbu-Content-Type": "text/csv" } });
    },
    [`PUT /api/notes${RATES}`]: async (r) => {
      saved = (await r.json()) as { content: string; version: string };
      return json(200, noteView(RATES, saved.content, "v2"));
    },
  });
}

beforeEach(() => {
  saved = null;
  asked = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("Update from source in Read mode", () => {
  it("asks for the source with the table's parameters, shows its host and URL, and writes the rows once, the formulas computed", async () => {
    api(view());
    renderApp(`/notes${RATES}`);
    const button = await screen.findByRole("button", { name: "Update from source" });
    await waitFor(() => expect(button).toBeEnabled());
    expect(button).toHaveAttribute("title", "https://rates.example.com/api/rates.csv?from=now-30d");
    expect(button).toHaveAccessibleDescription("Fetches https://rates.example.com/api/rates.csv?from=now-30d");
    expect(screen.getByText("from rates.example.com")).toBeInTheDocument();
    const query = new URL(asked[0].url).searchParams;
    expect(query.get("path")).toBe(SOURCE);
    expect(query.getAll("param")).toEqual(["from=now-30d"]);

    await userEvent.click(button);

    await screen.findByText("Updated: 2 rows.");
    expect(asked.at(-1)!.body).toEqual({ path: SOURCE, version: "s1", params: ["from=now-30d"] });
    expect(saved).toEqual({ version: "v1", content: table(["| 2026-12-01 | 1.5 | 3 |", "| 2026-12-02 | 2 | 4 |"]) });
  });

  it("says when the source brings what the table holds, and writes nothing", async () => {
    api(view(), "Day;Rate\n2026-11-30;1\n");
    renderApp(`/notes${RATES}`);
    const button = await screen.findByRole("button", { name: "Update from source" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await screen.findByText("Already up to date.");
    expect(saved).toBeNull();
  });

  it("leads to the settings, filled in, where the host isn't allowed", async () => {
    api(view({ site: null }));
    renderApp(`/notes${RATES}`);
    const link = await screen.findByRole("link", { name: "Allow rates.example.com" });
    expect(link).toHaveAttribute("href", "/settings/fetching?add=rates.example.com");
    expect(screen.getByText(/You haven't allowed rates\.example\.com yet\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update from source" })).toBeDisabled();
  });

  it("leads to the confirmation where another member last changed the source", async () => {
    api(view({ byOther: true, confirmed: false }));
    renderApp(`/notes${RATES}`);
    const link = await screen.findByRole("link", { name: "Look at it first" });
    expect(link).toHaveAttribute("href", `/settings/fetching?confirm=${encodeURIComponent(SOURCE)}`);
    expect(screen.getByRole("button", { name: "Update from source" })).toBeDisabled();
  });

  it("says what is wrong with a source that can't run, and links to it", async () => {
    api(view({ problems: ["The parameter 'to' is unknown."], bound: null }));
    renderApp(`/notes${RATES}`);
    const line = (await screen.findByRole("link", { name: "Open the source" })).parentElement!;
    expect(within(line).getByText(/The source can't run: The parameter 'to' is unknown\./)).toBeInTheDocument();
  });

  it("isn't there where the server doesn't fetch", async () => {
    api(view(), undefined, false);
    renderApp(`/notes${RATES}`);
    await screen.findByRole("heading", { level: 1, name: "Rates" });
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: "Update from source" })).not.toBeInTheDocument();
  });
});
