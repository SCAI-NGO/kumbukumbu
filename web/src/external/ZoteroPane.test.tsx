// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import { fakeApi, json } from "../test/app";
import AddFrom from "./AddFrom";

type Hit = components["schemas"]["ZoteroHitView"];
type Collection = components["schemas"]["ZoteroCollection"];

beforeEach(() => localStorage.setItem("kumbu.addFrom.source", "zotero"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const hit = (over: Partial<Hit>): Hit => ({
  library: "users/101",
  key: "ABCD2345",
  title: "Fish oil, Raynaud’s syndrome, and undiscovered public knowledge",
  creators: "Don R. Swanson",
  year: "1986",
  itemType: "journalArticle",
  hasPdf: true,
  annotations: 0,
  alreadyIn: null,
  home: null,
  joins: false,
  privateCount: 0,
  ...over,
});

const swanson = hit({});
const rand = hit({ key: "RAND1964", title: "The Virtue of Selfishness", creators: "Ayn Rand", year: "1964", itemType: "book", hasPdf: false });
const schiller = hit({ key: "SCHI1795", title: "On the Aesthetic Education of Man", creators: "Friedrich Schiller", year: null, itemType: "book", annotations: 5 });

const collections: Collection[] = [
  { key: "LBD00001", name: "Literature-based discovery", parent: null },
  { key: "AEST0001", name: "Aesthetics", parent: null },
  { key: "SCHI0001", name: "Schiller", parent: "AEST0001" },
];

function setup({ connected = true, hits = [swanson, rand] as Hit[], folder = "/Philosophy/Papers" } = {}) {
  const searched: URLSearchParams[] = [];
  const posted: unknown[] = [];
  fakeApi({
    "GET /api/account/wikipedia": () => json(200, { languages: ["en"], all: ["en"], offered: true }),
    "GET /api/account/zotero": () =>
      json(
        200,
        connected
          ? { offered: true, connected: true, username: "chris", libraries: [{ ref: "users/101", name: "My Library" }, { ref: "groups/4711", name: "Reading circle" }], notes: true, write: false }
          : { offered: true, connected: false },
      ),
    "GET /api/wikipedia/search": () => json(200, []),
    "GET /api/zotero/search": (r) => {
      searched.push(new URL(r.url).searchParams);
      return json(200, hits);
    },
    "GET /api/zotero/collections": () => json(200, collections),
    "POST /api/zotero/items": async (r) => {
      const body = (await r.json()) as { inputs: string[] };
      posted.push(body);
      return json(
        200,
        body.inputs.map((input, i) => (i === 0 ? { input, path: "/Philosophy/Papers/Fish oil.md", refusal: null } : { input, path: null, refusal: "Not in your Zotero library. Add it in Zotero first; Kumbu² only reads." })),
      );
    },
  });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AddFrom folder={folder} onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { searched, posted, onClose };
}

const field = () => screen.findByRole("searchbox", { name: "Search your Zotero library, or paste a link, key or DOI" });
const row = async (title: string) => (await screen.findByText(title)).closest("li")!;

describe("ZoteroPane", () => {
  it("switches to Zotero for a pasted DOI and takes it as it is, without a search", async () => {
    localStorage.setItem("kumbu.addFrom.source", "wikipedia");
    const { searched, posted } = setup();
    await userEvent.click(await screen.findByRole("searchbox", { name: "Search Wikipedia or paste a link" }));
    await userEvent.paste("10.1353/pbm.1986.0087");
    expect(await screen.findByRole("radio", { name: "Zotero" })).toBeChecked();
    expect(await field()).toHaveValue("10.1353/pbm.1986.0087");
    expect(await screen.findByRole("checkbox", { name: /10\.1353\/pbm\.1986\.0087/ })).toBeChecked();
    // Past the typing pause: a DOI is taken as it is, never searched.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(searched).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Add 1 item" }));
    await vi.waitFor(() => expect(posted).toEqual([{ inputs: ["10.1353/pbm.1986.0087"], folder: "/Philosophy/Papers" }]));
  });

  it("searches the library chosen, her own first and named My library", async () => {
    const { searched } = setup();
    const library = await screen.findByRole("combobox", { name: "Library" });
    expect(within(library).getAllByRole("option").map((o) => o.textContent)).toEqual(["My library", "Reading circle"]);
    await vi.waitFor(() => expect(searched.at(-1)?.get("library")).toBe("users/101"));
    await userEvent.selectOptions(library, "Reading circle");
    await vi.waitFor(() => expect(searched.at(-1)?.get("library")).toBe("groups/4711"));
    expect(searched.at(-1)?.get("folder")).toBe("/Philosophy/Papers");
  });

  it("offers the library's collections nested, All items first, and searches the one chosen", async () => {
    const { searched } = setup();
    const collection = await screen.findByRole("combobox", { name: "Collection" });
    await within(collection).findByRole("option", { name: "Schiller" });
    const options = within(collection).getAllByRole("option");
    expect(options.map((o) => o.textContent?.trim())).toEqual(["All items", "Aesthetics", "Schiller", "Literature-based discovery"]);
    // Nested: the child is set in below its parent.
    expect(options[2].textContent!.length).toBeGreaterThan("Schiller".length);
    await userEvent.selectOptions(collection, options[2]);
    await vi.waitFor(() => expect(searched.at(-1)?.get("collection")).toBe("SCHI0001"));
  });

  it("searches only annotated items when asked", async () => {
    const { searched } = setup();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Only annotated" }));
    await vi.waitFor(() => expect(searched.at(-1)?.get("annotated")).toBe("true"));
  });

  it("shows each item with its creators, type and year, and badges for its PDF and annotations", async () => {
    setup({ hits: [swanson, rand, schiller] });
    const fish = await row(swanson.title);
    expect(fish).toHaveTextContent("Don R. Swanson · Journal article · 1986");
    expect(fish).toHaveTextContent("PDF");
    expect(fish).not.toHaveTextContent("No PDF");
    expect(await row(rand.title)).toHaveTextContent("Ayn Rand · Book · 1964");
    expect(await row(rand.title)).toHaveTextContent("No PDF");
    expect(await row(schiller.title)).toHaveTextContent("Friedrich Schiller · Book");
    expect(await row(schiller.title)).toHaveTextContent("5 annotations");
  });

  it("shows an item whose work is in this vault as already there, linked, with nothing to tick", async () => {
    setup({ hits: [{ ...schiller, alreadyIn: "/Philosophy/Papers/On the Aesthetic Education of Man.md", home: "Chris" }] });
    const there = await row(schiller.title);
    expect(there).toHaveTextContent("Already in /Philosophy/Papers/On the Aesthetic Education of Man");
    expect(there).not.toHaveTextContent("join");
    expect(within(there).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(there).getByRole("link", { name: "/Philosophy/Papers/On the Aesthetic Education of Man" })).toBeInTheDocument();
  });

  it("lets her join a work another person added, saying whose it is", async () => {
    const { posted } = setup({ hits: [{ ...schiller, alreadyIn: "/Philosophy/Papers/On the Aesthetic Education of Man.md", home: "Chris", joins: true }] });
    const there = await row(schiller.title);
    expect(there).toHaveTextContent("Already in /Philosophy/Papers/On the Aesthetic Education of Man (Chris added it): your annotations join it");
    await userEvent.click(within(there).getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Add 1 item" }));
    await vi.waitFor(() => expect(posted).toEqual([{ inputs: ["users/101/SCHI1795"], folder: "/Philosophy/Papers" }]));
  });

  it("says how many of the ticked items' annotations stay out of a shared vault, only where there are such", async () => {
    setup({ hits: [{ ...swanson, privateCount: 2 }, rand] });
    await userEvent.click(await screen.findByRole("checkbox", { name: new RegExp(rand.title) }));
    expect(screen.queryByText(/tagged private/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: /Fish oil/ }));
    expect(screen.getByText("2 of your annotations are tagged private in Zotero: they stay out of this shared vault.")).toBeInTheDocument();
  });

  it("asks her to connect her library first, linking Settings › Data sources › Zotero, without a search", async () => {
    const { searched, onClose } = setup({ connected: false });
    const link = await screen.findByRole("link", { name: "Settings › Data sources › Zotero" });
    expect(link).toHaveAttribute("href", "/settings/data-sources/zotero");
    expect(link.closest("p")).toHaveTextContent("Connect your Zotero library first: Settings › Data sources › Zotero. You can read every Zotero item in this vault without it.");
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    await userEvent.click(link);
    expect(onClose).toHaveBeenCalled();
    expect(searched).toEqual([]);
  });

  it("adds the items ticked in one request, as library and key, and says what became of each", async () => {
    const { posted } = setup();
    await userEvent.click(await screen.findByRole("checkbox", { name: /Fish oil/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: new RegExp(rand.title) }));
    await userEvent.click(screen.getByRole("button", { name: "Add 2 items" }));
    await vi.waitFor(() => expect(posted).toEqual([{ inputs: ["users/101/ABCD2345", "users/101/RAND1964"], folder: "/Philosophy/Papers" }]));
    const outcomes = await screen.findByRole("list", { name: "What became of them" });
    expect(outcomes).toHaveTextContent(`${swanson.title}: Added as /Philosophy/Papers/Fish oil`);
    expect(outcomes).toHaveTextContent(`${rand.title}: Not in your Zotero library. Add it in Zotero first; Kumbu² only reads.`);
    expect(outcomes).toHaveFocus();
  });
});
