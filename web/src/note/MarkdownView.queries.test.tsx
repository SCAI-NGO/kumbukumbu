// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunRequest, Runner } from "../queries/contract";
import { fakeRunner, RunnerContext, type Fixture } from "../queries/fakeRunner";
import { NoteQuery } from "../queries/noteQuery";
import { projects, viewRun } from "../queries/testFixtures";
import { fakeApi, json } from "../test/app";
import MarkdownView from "./MarkdownView";
import { splitFrontmatter } from "./properties";
import type { LinkView } from "./wikiLinks";

const NOTE = "/Work/Review.md";
const QUERY = "/Work/Queries/Due in a month.md";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const twoBlocks = ["# Review", "", "```base", "views:", "  - type: table", "    name: First", "```", "", "Between.", "", "```base", "views:", "  - type: table", "    name: Second", "```", ""].join("\n");

function show(content: string, { runner, links = [], at = "/", onWriteAt, onEditQuery }: { runner: Runner | null; links?: LinkView[]; at?: string; onWriteAt?(offset: number): void; onEditQuery?(index: number): void }) {
  const { body } = splitFrontmatter(content);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[at]}>
        <RunnerContext.Provider value={runner}>
          <NoteQuery path={NOTE} content={content} body={body} inUrl onWriteAt={onWriteAt} onEditQuery={onEditQuery}>
            <MarkdownView source={body} links={links} tasksDisabled={false} onToggleTask={vi.fn()} onCreateMissing={vi.fn()} path={NOTE} />
          </NoteQuery>
        </RunnerContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Records each request, answering from the fixtures. */
function recording(fixtures: Record<string, Fixture>) {
  const seen: RunRequest[] = [];
  const inner = fakeRunner(fixtures);
  const runner: Runner = (r) => (seen.push(r), inner(r));
  return { runner, seen };
}

const tables = { views: { First: viewRun(projects) } } satisfies Fixture;

describe("base blocks in a note (5.1, E6)", () => {
  it("offer Edit query… on the block they are, only where the note may be written (C6)", async () => {
    const onEditQuery = vi.fn();
    const user = userEvent.setup();
    const { runner } = recording({ [NOTE]: { views: { First: viewRun(projects), Second: viewRun(projects) } } });
    show(twoBlocks, { runner, onEditQuery });
    await screen.findAllByRole("table");
    await user.click(screen.getAllByRole("button", { name: "Block menu" })[1]!);
    await user.click(screen.getByRole("menuitem", { name: "Edit query…" }));
    expect(onEditQuery).toHaveBeenCalledWith(1);
    cleanup();
    show(twoBlocks, { runner });
    await screen.findAllByRole("table");
    await user.click(screen.getAllByRole("button", { name: "Block menu" })[0]!);
    expect(screen.queryByRole("menuitem", { name: "Edit query…" })).not.toBeInTheDocument();
  });

  it("stay their code while the app has no runner", () => {
    show(twoBlocks, { runner: null });
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getAllByText(/name: First/).length).toBeGreaterThan(0);
  });

  it("run as tables with the note as `this`, each its own block", async () => {
    const { runner, seen } = recording({ [NOTE]: tables });
    show(twoBlocks, { runner });
    expect(await screen.findAllByRole("table")).toHaveLength(2);
    expect(seen.map((r) => [r.path, r.block])).toEqual([[NOTE, 0], [NOTE, 1]]);
    expect(screen.getByText("Between.")).toBeInTheDocument();
  });

  it("run only once they scroll into view (E8)", async () => {
    const observers: { cb: IntersectionObserverCallback; el?: Element }[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        o: { cb: IntersectionObserverCallback; el?: Element };
        constructor(cb: IntersectionObserverCallback) {
          this.o = { cb };
          observers.push(this.o);
        }
        observe(el: Element) {
          this.o.el = el;
        }
        disconnect() {}
      },
    );
    const { runner, seen } = recording({ [NOTE]: tables });
    show(twoBlocks, { runner });
    expect(seen).toHaveLength(0);
    const first = observers.find((o) => o.el?.getAttribute("data-base-block") === "0")!;
    await act(async () => first.cb([{ isIntersecting: true, target: first.el! } as IntersectionObserverEntry], null as never));
    expect(seen.map((r) => r.block)).toEqual([0]);
  });

  it("puts the caret at a syntax error's position in Write (F7)", async () => {
    const onWriteAt = vi.fn();
    const { runner } = recording({ [NOTE]: { failure: { code: "syntax", message: "Use == to compare.", position: 7, param: null } } });
    show(twoBlocks, { runner, onWriteAt });
    await userEvent.click((await screen.findAllByRole("button", { name: "Show code" }))[0]);
    // The first block's YAML starts on the line after its fence.
    expect(onWriteAt).toHaveBeenCalledWith(twoBlocks.indexOf("views:") + 7);
  });
});

const queryNote = ["---", "type: query", "params:", "  month:", "    type: number", "    required: true", "---", "What's due in a month.", "", "```base", "views:", "  - type: table", "    name: First", "```", ""].join("\n");

describe("the query note's view (5.2)", () => {
  it("puts the form above the first block and runs with the address's arguments (G2, G5)", async () => {
    const { runner, seen } = recording({ [NOTE]: tables });
    show(queryNote, { runner, at: "/?month=12" });
    const form = screen.getByRole("search", { name: "Parameters" });
    const table = await screen.findByRole("table");
    expect(form.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("What's due in a month.").compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(seen[0].args).toEqual({ month: "12" });
  });

  it("asks for a missing parameter without running (G4)", () => {
    const { runner, seen } = recording({ [NOTE]: tables });
    show(queryNote, { runner });
    expect(screen.getByText(/to see results/, { selector: "p" })).toHaveTextContent("Fill in month to see results.");
    expect(seen).toHaveLength(0);
  });

  it("says what the link gave that the query doesn't take", () => {
    const { runner } = recording({ [NOTE]: tables });
    show(queryNote, { runner, at: "/?month=12&colour=blue" });
    expect(screen.getByText("Ignored from the link: colour=blue")).toBeInTheDocument();
  });
});

describe("an embedded query (5.3)", () => {
  it("shows its results with the embedding note's properties as arguments", async () => {
    fakeApi({
      [`GET /api/notes${encodeURI(QUERY)}`]: () => json(200, { path: QUERY, content: queryNote, version: "r1", lastWriter: "ada", lastWriteAt: "2026-11-12T09:00:00Z" }),
      [`GET /api/links${encodeURI(QUERY)}`]: () => json(200, []),
    });
    const { runner, seen } = recording({ [QUERY]: tables });
    const raw = "![[Due in a month]]";
    show(["---", "month: 12", "---", raw, ""].join("\n"), { runner, links: [{ line: 4, raw, kind: "note", path: QUERY, target: "Due in a month", candidates: [] }] });
    const card = await screen.findByRole("region", { name: "Embedded query: Due in a month" });
    expect(await within(card).findByRole("table")).toBeInTheDocument();
    expect(within(card).getByLabelText("Arguments")).toHaveTextContent("month12this note");
    expect(seen[0]).toMatchObject({ path: QUERY, args: { month: "12" } });
  });
});
