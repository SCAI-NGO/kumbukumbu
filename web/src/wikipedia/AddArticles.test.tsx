// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, within } from "@testing-library/react";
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

type Answer = () => Response;

function setup({
  languages = ["de", "en"] as string[] | null,
  rows = [schiller, band] as SearchRow[],
  search,
  meanings = [meaning] as SearchRow[],
  folder = "/Wiki/People",
}: { languages?: string[] | null; rows?: SearchRow[]; search?: Answer; meanings?: SearchRow[]; folder?: string } = {}) {
  const searched: string[] = [];
  const posted: unknown[] = [];
  const saved: unknown[] = [];
  const asked: string[] = [];
  let stored = languages;
  fakeApi({
    "GET /api/account/wikipedia": () => json(200, { languages: stored, known: ["de", "en", "fr", "tlh"], allowed: true }),
    "PUT /api/account/wikipedia": async (r) => {
      const body = (await r.json()) as { languages: string[] };
      saved.push(body);
      stored = body.languages;
      return json(200, { languages: stored, known: ["de", "en", "fr", "tlh"], allowed: true });
    },
    "GET /api/wikipedia/search": (r) => {
      searched.push(new URL(r.url).searchParams.get("q")!);
      return search ? search() : json(200, rows);
    },
    "GET /api/wikipedia/meanings": (r) => {
      const query = new URL(r.url).searchParams;
      asked.push(`${query.get("lang")}:${query.get("title")}`);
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
  return { searched, posted, saved, asked, onClose };
}

const field = () => screen.findByRole("searchbox", { name: "Search Wikipedia or paste a link" });

describe("AddArticles", () => {
  it("searches once, 300 ms after the typing stops", async () => {
    const { searched } = setup();
    await userEvent.type(await field(), "Schiller");
    await screen.findByRole("checkbox", { name: /Schiller \(Band\)/ });
    await new Promise((r) => setTimeout(r, 400));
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
    await screen.findByRole("link", { name: "Wiki/People/Q22670" });
    expect(posted).toEqual([{ inputs: ["Q22670", "Q101"], folder: "/Wiki/People" }]);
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
    expect(within(row).getByRole("link", { name: "Wiki/People/Der Dichter Schiller" })).toHaveAttribute("href", "/notes/Wiki/People/Der%20Dichter%20Schiller.md");
    expect(row).toHaveTextContent("Already in Wiki/People/Der Dichter Schiller");
  });

  it("opens a disambiguation page's meanings in place", async () => {
    const { asked } = setup({ rows: [page] });
    await userEvent.type(await field(), "Schiller");
    await userEvent.click(await screen.findByRole("button", { name: /Schiller \(Begriffsklärung\)/ }));
    expect(await screen.findByRole("checkbox", { name: /Schiller \(Schiff\)/ })).toBeInTheDocument();
    expect(asked).toEqual(["de:Schiller (Begriffsklärung)"]);
  });

  it("shows the server's wait sentence when Wikipedia asks to wait", async () => {
    setup({ search: () => new Response(JSON.stringify({ error: "Wikipedia asks us to wait; try again in 30 seconds." }), { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "30" } }) });
    await userEvent.type(await field(), "Schiller");
    expect(await screen.findByRole("alert")).toHaveTextContent("Wikipedia asks us to wait; try again in 30 seconds.");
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
