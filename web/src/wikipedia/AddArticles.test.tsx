// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOfflineMode } from "../offline/mode";
import { fakeApi, json } from "../test/app";
import AddArticles, { proposedLanguages } from "./AddArticles";
import type { SearchRow } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useOfflineMode.setState({ offline: false });
});

const schiller: SearchRow = {
  item: "Q22670",
  languages: [
    { language: "de", title: "Friedrich Schiller", description: "deutscher Dichter" },
    { language: "en", title: "Friedrich Schiller", description: "German poet" },
  ],
  disambiguation: false,
  already: null,
};
const band: SearchRow = { item: "Q101", languages: [{ language: "de", title: "Schiller (Band)", description: "deutsche Elektro-Band" }], disambiguation: false, already: null };
const present: SearchRow = { ...schiller, item: "Q5", already: "/Wiki/People/Der Dichter Schiller.md" };
const meaning: SearchRow = { item: "Q7", languages: [{ language: "de", title: "Schiller (Schiff)", description: "ein Schiff" }], disambiguation: false, already: null };
const page: SearchRow = { item: null, languages: [{ language: "de", title: "Schiller (Begriffsklärung)", description: null }], disambiguation: true, already: null };

type Answer = (q: string) => Response;

function setup({
  languages = ["de", "en"] as string[] | null,
  rows = [schiller, band] as SearchRow[],
  search,
  meanings = [meaning] as SearchRow[],
  folder = "/Wiki/People",
  elsewhere,
}: { languages?: string[] | null; rows?: SearchRow[]; search?: Answer; meanings?: SearchRow[]; folder?: string; elsewhere?: string[] } = {}) {
  const searched: string[] = [];
  const posted: unknown[] = [];
  const saved: unknown[] = [];
  const asked: string[] = [];
  // The folder each search and each meanings request named: its vault decides what is "already in" (external notes design §5.1).
  const folders: (string | null)[] = [];
  let stored = languages;
  let reads = 0;
  fakeApi({
    // `elsewhere`: what another device saved after the first read.
    "GET /api/account/wikipedia": () => {
      if (reads++ > 0 && elsewhere && stored === null) stored = elsewhere;
      return json(200, { languages: stored, all: ["de", "en", "fr", "tlh"], offered: true });
    },
    "PUT /api/account/wikipedia": async (r) => {
      const body = (await r.json()) as { languages: string[] };
      saved.push(body);
      stored = body.languages;
      return json(200, { languages: stored, all: ["de", "en", "fr", "tlh"], offered: true });
    },
    "GET /api/wikipedia/search": (r) => {
      const query = new URL(r.url).searchParams;
      const q = query.get("q")!;
      searched.push(q);
      folders.push(query.get("folder"));
      return search ? search(q) : json(200, rows);
    },
    "GET /api/wikipedia/meanings": (r) => {
      const query = new URL(r.url).searchParams;
      asked.push(`${query.get("lang")}:${query.get("title")}`);
      folders.push(query.get("folder"));
      return json(200, meanings);
    },
    "POST /api/wikipedia/articles": async (r) => {
      const body = (await r.json()) as { inputs: string[] };
      posted.push(body);
      return json(
        200,
        body.inputs.map((input) => ({ input, path: `/Wiki/People/${input}.md`, refusal: null })),
      );
    },
  });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AddArticles folder={folder} onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { searched, posted, saved, asked, folders, onClose };
}

const field = () => screen.findByRole("searchbox", { name: "Search Wikipedia or paste a link" });

describe("AddArticles", () => {
  it("searches once, 300 ms after the typing stops", async () => {
    const { searched } = setup();
    const input = await field();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fireEvent.change(input, { target: { value: "Schill" } });
      await act(() => vi.advanceTimersByTimeAsync(200));
      fireEvent.change(input, { target: { value: "Schiller" } });
      await act(() => vi.advanceTimersByTimeAsync(299));
      expect(searched).toEqual([]);
      await act(() => vi.advanceTimersByTimeAsync(1));
      await act(() => vi.runOnlyPendingTimersAsync());
    } finally {
      vi.useRealTimers();
    }
    await screen.findByRole("checkbox", { name: /Schiller \(Band\)/ });
    expect(searched).toEqual(["Schiller"]);
  });

  it("shows each row with its languages and Wikipedia's description", async () => {
    setup();
    await userEvent.type(await field(), "Schiller");
    const row = (await screen.findByRole("checkbox", { name: /Friedrich Schiller/ })).closest("li")!;
    expect(row).toHaveTextContent("DE · EN");
    expect(row).toHaveTextContent("deutscher Dichter");
  });

  it("adds the two rows ticked in one request, to the folder she is in", async () => {
    const { posted } = setup();
    await userEvent.type(await field(), "Schiller");
    await userEvent.click(await screen.findByRole("checkbox", { name: /Friedrich Schiller/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Schiller \(Band\)/ }));
    await userEvent.click(screen.getByRole("button", { name: "Add 2 articles" }));
    await screen.findByRole("link", { name: "People/Q22670" });
    expect(posted).toEqual([{ inputs: ["Q22670", "Q101"], folder: "/Wiki/People" }]);
    // Said by its title, in the status that was there all along, and the focus on it.
    const outcomes = screen.getByRole("list", { name: "What became of them" });
    expect(outcomes).toHaveTextContent("Friedrich Schiller: Added as People/Q22670");
    expect(outcomes).toHaveTextContent("Schiller (Band): Added as People/Q101");
    expect(outcomes.closest("[role=status]")).toBeInTheDocument();
    expect(outcomes).toHaveFocus();
  });

  it("keeps what she ticked across searches, shown as Selected, where she can untick it", async () => {
    const { posted } = setup({ search: (q) => json(200, q === "Schiller" ? [schiller, band] : [meaning]) });
    expect(screen.queryByRole("region", { name: "Selected" })).not.toBeInTheDocument();
    await userEvent.type(await field(), "Schiller");
    await userEvent.click(await screen.findByRole("checkbox", { name: /Friedrich Schiller/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Schiller \(Band\)/ }));
    await userEvent.clear(screen.getByRole("searchbox", { name: "Search Wikipedia or paste a link" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search Wikipedia or paste a link" }), "Schiff");
    await screen.findByRole("checkbox", { name: /Schiller \(Schiff\)/ });
    const selected = screen.getByRole("region", { name: "Selected" });
    expect(within(selected).getByRole("checkbox", { name: "Friedrich Schiller" })).toBeChecked();
    await userEvent.click(within(selected).getByRole("checkbox", { name: "Schiller (Band)" }));
    expect(within(selected).queryByRole("checkbox", { name: "Schiller (Band)" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: /Schiller \(Schiff\)/ }));
    await userEvent.click(screen.getByRole("button", { name: "Add 2 articles" }));
    await vi.waitFor(() => expect(posted).toEqual([{ inputs: ["Q22670", "Q7"], folder: "/Wiki/People" }]));
  });

  it("adds at most 50 at once, as the server takes", async () => {
    const many = Array.from({ length: 51 }, (_, i): SearchRow => ({ item: `Q${1000 + i}`, languages: [{ language: "de", title: `Artikel ${i}`, description: null }], disambiguation: false, already: null }));
    setup({ rows: many });
    await userEvent.type(await field(), "Artikel");
    await screen.findByText("Artikel 50");
    // Found once, by position: naming 51 checkboxes one by one is slow.
    const boxes = screen.getAllByRole("checkbox");
    for (const box of boxes.slice(0, 50)) fireEvent.click(box);
    expect(screen.getByRole("button", { name: "Add 50 articles" })).toBeEnabled();
    fireEvent.click(boxes[50]);
    expect(screen.getByRole("button", { name: "Add 51 articles" })).toBeDisabled();
    expect(screen.getByText("At most 50 at once.")).toBeInTheDocument();
  });

  it("takes a pasted link straight into the inputs, without a search", async () => {
    const { posted, searched } = setup();
    const link = "https://de.wikipedia.org/wiki/Friedrich_Schiller";
    await userEvent.click(await field());
    await userEvent.paste(link);
    expect(await screen.findByRole("checkbox", { name: link })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Add 1 article" }));
    await vi.waitFor(() => expect(posted).toEqual([{ inputs: [link], folder: "/Wiki/People" }]));
    expect(searched).toEqual([]);
  });

  it("shows an article already there as not selectable, with a link to it", async () => {
    setup({ rows: [present] });
    await userEvent.type(await field(), "Schiller");
    const row = (await screen.findByText("Friedrich Schiller")).closest("li")!;
    expect(within(row).getByRole("checkbox")).toBeDisabled();
    expect(within(row).getByRole("checkbox")).toHaveAccessibleDescription("Already in People/Der Dichter Schiller");
    expect(within(row).getByRole("link", { name: "People/Der Dichter Schiller" })).toHaveAttribute("href", "/notes/Wiki/People/Der%20Dichter%20Schiller.md");
  });

  it("opens a disambiguation page's meanings in place", async () => {
    const { asked, folders } = setup({ rows: [page] });
    await userEvent.type(await field(), "Schiller");
    const opener = await screen.findByRole("button", { name: /Schiller \(Begriffsklärung\)/ });
    await userEvent.dblClick(opener);
    expect(await screen.findByRole("checkbox", { name: /Schiller \(Schiff\)/ })).toHaveFocus();
    expect(asked).toEqual(["de:Schiller (Begriffsklärung)"]);
    expect(folders).toEqual(["/Wiki/People", "/Wiki/People"]);
  });

  it("shows the server's wait sentence when Wikipedia asks to wait", async () => {
    setup({ search: () => new Response(JSON.stringify({ error: "Wikipedia asks us to wait; try again in 30 seconds." }), { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "30" } }) });
    await userEvent.type(await field(), "Schiller");
    expect(await screen.findByRole("alert")).toHaveTextContent("Wikipedia asks us to wait; try again in 30 seconds.");
  });

  it("shows the server's sentence when Wikipedia is away, and the app's own for a fault of Kumbu²", async () => {
    let status = 502;
    setup({ search: () => new Response(JSON.stringify({ error: "Wikipedia doesn't answer just now." }), { status, headers: { "Content-Type": "application/json", "X-Kumbu-Version": "1" } }) });
    await userEvent.type(await field(), "Schiller");
    expect(await screen.findByRole("alert")).toHaveTextContent("Wikipedia doesn't answer just now.");
    status = 500;
    await userEvent.type(screen.getByRole("searchbox", { name: "Search Wikipedia or paste a link" }), "s");
    await vi.waitFor(() => expect(screen.getByRole("alert")).not.toHaveTextContent("Wikipedia doesn't answer just now."));
  });

  it("says why when her languages can't be read", async () => {
    setup();
    fakeApi({ "GET /api/account/wikipedia": () => json(403, { error: "Wikipedia is switched off on this server." }) });
    cleanup();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <AddArticles folder="/Wiki" onClose={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Wikipedia is switched off on this server.");
  });

  it("keeps the focus on a language she moves, on the other arrow at the edge, and says its place", async () => {
    setup({ languages: ["de", "en", "fr"] });
    await userEvent.click(await screen.findByRole("button", { name: /German, English, French/ }));
    const picker = screen.getByRole("dialog", { name: "Wikipedia languages" });
    await userEvent.click(within(picker).getByRole("button", { name: "Move English down" }));
    expect(within(picker).getByRole("button", { name: "Move English up" })).toHaveFocus();
    expect(within(picker).getByText("English, 3 of 3")).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(within(picker).getByRole("button", { name: "Move English up" })).toHaveFocus();
    expect(within(picker).getByText("English, 2 of 3")).toBeInTheDocument();
    await userEvent.click(within(picker).getByRole("checkbox", { name: "English" }));
    expect(within(picker).getByRole("checkbox", { name: "French" })).toHaveFocus();
  });

  it("shows her languages by name, and the picker saves them in the order she gives", async () => {
    const { saved } = setup();
    await userEvent.click(await screen.findByRole("button", { name: /German, English/ }));
    const picker = screen.getByRole("dialog", { name: "Wikipedia languages" });
    await userEvent.click(within(picker).getByRole("button", { name: "Move English up" }));
    await userEvent.type(within(picker).getByRole("searchbox", { name: "Find a language" }), "fre");
    await userEvent.click(within(picker).getByRole("checkbox", { name: "French" }));
    await userEvent.click(within(picker).getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(saved).toEqual([{ languages: ["en", "de", "fr"] }]));
    expect(await screen.findByRole("button", { name: /English, German, French/ })).toBeInTheDocument();
  });

  it("proposes the app's language and English while she has none, and saves them on the first search", async () => {
    const { saved, searched } = setup({ languages: null });
    expect(await screen.findByRole("button", { name: /English/ })).toBeInTheDocument();
    await userEvent.type(await field(), "Schiller");
    await screen.findByRole("checkbox", { name: /Friedrich Schiller/ });
    expect(saved).toEqual([{ languages: ["en"] }]);
    expect(searched).toEqual(["Schiller"]);
  });

  it("leaves a choice made on another device meanwhile as it is", async () => {
    const { saved, searched } = setup({ languages: null, elsewhere: ["de"] });
    await userEvent.type(await field(), "Schiller");
    await screen.findByRole("checkbox", { name: /Friedrich Schiller/ });
    expect(saved).toEqual([]);
    expect(searched).toEqual(["Schiller"]);
    expect(screen.getByRole("button", { name: /German/ })).toBeInTheDocument();
  });

  it("proposes the app's language first, then English, each once and only if Wikipedia has it", () => {
    expect(proposedLanguages("de", ["de", "en"])).toEqual(["de", "en"]);
    expect(proposedLanguages("en", ["de", "en"])).toEqual(["en"]);
    expect(proposedLanguages("pt-BR", ["pt", "en"])).toEqual(["pt", "en"]);
    expect(proposedLanguages("sw", ["de", "en"])).toEqual(["en"]);
  });

  it("says it needs a connection while offline, with search and add off", async () => {
    act(() => useOfflineMode.setState({ offline: true }));
    const { searched } = setup();
    expect(await screen.findByText("Needs a connection")).toBeInTheDocument();
    expect(await field()).toBeDisabled();
    expect(screen.getByRole("button", { name: /Add/ })).toBeDisabled();
    expect(searched).toEqual([]);
  });
});
