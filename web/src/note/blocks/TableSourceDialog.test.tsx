// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../../test/app";
import TableEditor from "./TableEditor";

const view = (path: string, over: Record<string, unknown> = {}) => ({
  path,
  url: "https://rates.example.com/rates.json",
  host: "rates.example.com",
  target: null,
  changedBy: "Ada",
  byOther: false,
  site: { label: null, hosts: ["rates.example.com"], prefixes: [], headers: [], anyHost: false },
  problems: [],
  version: "s1",
  confirmed: false,
  bound: "https://rates.example.com/rates.json",
  ...over,
});

let created: { path: string; content: string } | null;

const filters = [
  {
    name: "deadband",
    builtin: true,
    description: "Keeps a row when its value moved more than a band.",
    params: [
      { name: "column", type: "text", required: true, default: null, description: "The column of values", options: [], min: null, max: null },
      { name: "band", type: "number", required: false, default: "1", description: null, options: [], min: null, max: null },
    ],
    problems: [],
  },
  { name: "/Work/Filters/broken.py", builtin: false, description: null, params: [], problems: ["No header."] },
];

function api(over: Record<string, unknown> = {}, { filtersOn = false, filter = null as string | null } = {}) {
  fakeApi({
    "GET /api/session": () => json(200, { filtersEnabled: filtersOn }),
    "GET /api/account/filters": () => json(200, filters),
    "GET /api/account/fetch-sources/list": () =>
      json(200, [
        { path: "/Work/Sources/fx.md", host: "fx.example.com", format: null, problems: [], filter },
        { path: "/Work/Plans/Sources/rates.md", host: "rates.example.com", format: "json", problems: [] },
      ]),
    "GET /api/account/fetch-sources": (r) => json(200, view(new URL(r.url).searchParams.get("path")!, over)),
    "POST /api/account/fetch-sources/fetch": () =>
      new Response(JSON.stringify([{ Day: "2026-12-01", Rate: 1.5 }]), { status: 200, headers: { "Kumbu-Content-Type": "application/json" } }),
    "PUT /api/notes/Work/Sources/Rates.md": async (r) => {
      created = { path: "/Work/Sources/Rates.md", content: ((await r.json()) as { content: string }).content };
      return json(201, { path: "/Work/Sources/Rates.md", content: created.content, version: "n1" });
    },
  });
}

function open(text = "", { fromSource = false, fetches = true } = {}) {
  const onChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TableEditor text={text} path="/Work/Plans/Budget.md" fromSource={fromSource} fetches={fetches} onChange={onChange} />
    </QueryClientProvider>,
  );
  return () => onChange.mock.lastCall?.[0] as string | null;
}

beforeEach(() => {
  created = null;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a table from a source in the table editor", () => {
  it("lists the vault's sources, those beside the note first, and fills the grid from the one picked", async () => {
    api();
    const last = open("", { fromSource: true });
    const dialog = await screen.findByRole("dialog", { name: "From a source" });
    const list = await within(dialog).findByRole("list", { name: "Named sources in Work" });
    expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual(["/Plans/Sources/rates.mdrates.example.com", "/Sources/fx.mdfx.example.com"]);
    await userEvent.click(within(list).getAllByRole("button")[0]);
    expect(screen.queryByRole("dialog", { name: "From a source" })).not.toBeInTheDocument();
    expect(last()).toBe(["<!-- kumbu:table", "source:", "  note: /Plans/Sources/rates.md", "-->", "| Day | Rate |", "| --- | --- |", "| 2026-12-01 | 1.5 |"].join("\n"));
    expect(screen.getByText("Updated: 1 row.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update from source" })).toBeInTheDocument();
  });

  it("keeps the list of sources and the new-source form at their height, so the dialog scrolls rather than squeezing the list away", async () => {
    api({}, { filtersOn: true });
    open("", { fromSource: true });
    const dialog = await screen.findByRole("dialog", { name: "From a source" });
    const list = await within(dialog).findByRole("list", { name: "Named sources in Work" });
    // jsdom lays nothing out: in the scrolling column, neither part may shrink below what it holds.
    expect(list.closest("section")).toHaveClass("flex-none");
    expect(list.closest("section")).not.toHaveClass("min-h-0");
    expect(within(dialog).getByRole("form", { name: "New source from a URL" })).toHaveClass("flex-none");
  });

  it("makes a source from a URL in /Sources/ and fetches it", async () => {
    api();
    const last = open("", { fromSource: true });
    const dialog = await screen.findByRole("dialog", { name: "From a source" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Rates");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "URL" }), "https://rates.example.com/rates.json");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create and fetch" }));
    await screen.findByText("Updated: 1 row.");
    expect(created).toEqual({ path: "/Work/Sources/Rates.md", content: '---\ntype: source\nurl: "https://rates.example.com/rates.json"\n---\nA source for tables, made from its URL.\n' });
    expect(last()).toContain("  note: /Sources/Rates.md");
  });

  it("refuses a URL that isn't https", async () => {
    api();
    open("", { fromSource: true });
    const dialog = await screen.findByRole("dialog", { name: "From a source" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Rates");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "URL" }), "http://rates.example.com/");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create and fetch" }));
    expect(within(dialog).getByText(/Give an address that starts with https:\/\/\./)).toBeInTheDocument();
    expect(created).toBeNull();
  });

  it("says what is missing, with the link that fixes it, and changes nothing", async () => {
    api({ site: null });
    const last = open("", { fromSource: true });
    const dialog = await screen.findByRole("dialog", { name: "From a source" });
    await userEvent.click((await within(dialog).findAllByRole("button", { name: /rates\.md/ }))[0]);
    expect(await within(dialog).findByRole("link", { name: "Allow rates.example.com" })).toHaveAttribute("href", "/settings/fetching?add=rates.example.com");
    expect(last()).toBeNull();
  });

  it("stops updating a table from its source, its other settings kept", async () => {
    api();
    const text = ["<!-- kumbu:table", "source:", "  note: /Sources/fx.md", "formats:", "  Rate: number:2", "-->", "| Day | Rate |", "| --- | --- |", "| 2026-12-01 | 1.5 |"].join("\n");
    const last = open(text);
    await userEvent.click(screen.getByRole("button", { name: "From a source…" }));
    const dialog = await screen.findByRole("dialog", { name: "From a source" });
    expect(within(dialog).getByText("This table is updated from /Sources/fx.md.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Stop updating from it" }));
    expect(last()).toBe(["<!-- kumbu:table", "formats:", "  Rate: number:2", "-->", "| Day | Rate |", "| --- | --- |", "| 2026-12-01 | 1.5 |"].join("\n"));
  });

  it("offers a filter for a new source, says what it does and writes it with the values given", async () => {
    api({}, { filtersOn: true });
    open("", { fromSource: true });
    const dialog = await screen.findByRole("dialog", { name: "From a source" });
    const select = await within(dialog).findByRole("combobox", { name: "Filter" });
    expect(within(select).getByRole("option", { name: "/Filters/broken.py (can't run)" })).toBeDisabled();
    await userEvent.selectOptions(select, "deadband");
    expect(select).toHaveAccessibleDescription("Keeps a row when its value moved more than a band.");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "column (required)" }), "temp");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "band" }), "5");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Rates");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "URL" }), "https://rates.example.com/rates.json");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create and fetch" }));
    await screen.findByText("Updated: 1 row.");
    expect(created?.content).toBe(
      '---\ntype: source\nurl: "https://rates.example.com/rates.json"\nfilter: "deadband"\nfilter_args: {"column":"temp","band":5}\n---\nA source for tables, made from its URL.\n',
    );
  });

  it("writes nothing while a filter's required value is missing or a number isn't one", async () => {
    api({}, { filtersOn: true });
    open("", { fromSource: true });
    const dialog = await screen.findByRole("dialog", { name: "From a source" });
    await userEvent.selectOptions(await within(dialog).findByRole("combobox", { name: "Filter" }), "deadband");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Rates");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "URL" }), "https://rates.example.com/rates.json");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create and fetch" }));
    expect(within(dialog).getByText(/Give a value for column\./)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "column (required)" }), "temp");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "band" }), "five");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create and fetch" }));
    expect(within(dialog).getByText(/band takes a number\./)).toBeInTheDocument();
    expect(created).toBeNull();
  });

  it("shows a source's filter in the list, and offers none where the server runs no filters", async () => {
    api({}, { filter: "/Work/Filters/hot.py" });
    open("", { fromSource: true });
    const dialog = await screen.findByRole("dialog", { name: "From a source" });
    const list = await within(dialog).findByRole("list", { name: "Named sources in Work" });
    expect(within(list).getByText("filter: hot")).toBeInTheDocument();
    expect(within(dialog).queryByRole("combobox", { name: "Filter" })).not.toBeInTheDocument();
  });

  it("offers no source where the server doesn't fetch", () => {
    open("| a |\n| --- |\n| 1 |", { fetches: false });
    expect(screen.queryByRole("button", { name: "From a source…" })).not.toBeInTheDocument();
  });
});
