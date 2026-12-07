// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRunner, RunnerContext } from "../queries/fakeRunner";
import { codeHash } from "../python/provenance";
import { NoteQuery } from "../queries/noteQuery";
import { splitFrontmatter } from "./properties";

const blocks = vi.hoisted(() => ({ seen: [] as Record<string, unknown>[] }));
vi.mock("../python/PythonBlock", () => ({
  default: (props: Record<string, unknown>) => {
    blocks.seen.push(props);
    return <div data-testid="python-block">{`block ${String(props.number)}: ${String(props.code)}`}</div>;
  },
}));

const { default: MarkdownView } = await import("./MarkdownView");
type Highlight = import("./MarkdownView").Highlight;

const NOTE = "/Work/Budget.md";
const note = ["---", "title: Budget", "---", "# Budget", "", "```python", "a = 1", "```", "", "> ```py", "> b = 2", "> ```", "", "```js", "c", "```", ""].join("\n");

function show(
  content: string,
  { nested = false, inNote = true, writable = true, highlight = null, client = new QueryClient() }: { nested?: boolean; inNote?: boolean; writable?: boolean; highlight?: Highlight | null; client?: QueryClient } = {},
) {
  const { body } = splitFrontmatter(content);
  const view = <MarkdownView source={body} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} path={NOTE} nested={nested} highlight={highlight} />;
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RunnerContext.Provider value={fakeRunner({})}>
          {inNote ? (
            <NoteQuery path={NOTE} content={content} body={body} inUrl={false} onWriteAt={writable ? vi.fn() : undefined}>
              {view}
            </NoteQuery>
          ) : (
            view
          )}
        </RunnerContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  blocks.seen.length = 0;
});
afterEach(cleanup);

describe("python blocks in the note view", () => {
  it("are Python blocks, numbered in reading order, with the note, their code and where they end", () => {
    show(note);
    expect(screen.getAllByTestId("python-block").map((b) => b.textContent)).toEqual(["block 1: a = 1", "block 2: b = 2"]);
    const [first] = blocks.seen;
    expect(first).toMatchObject({ notePath: NOTE, code: "a = 1", canWrite: true });
    // The block's end in the body: right after its closing fence.
    const { body } = splitFrontmatter(note);
    expect(body.slice(0, first!.end as number).endsWith("```python\na = 1\n```")).toBe(true);
    expect(screen.getByText("c")).toBeInTheDocument();
  });

  it("carries an agent's change and its writer, as other blocks do", () => {
    show(note, { highlight: { lines: new Set([7]), writer: "Claude" } });
    const [first, second] = screen.getAllByTestId("python-block").map((b) => b.parentElement!);
    expect(first).toHaveAttribute("data-changed", "true");
    expect(first).toHaveAttribute("data-writer", "Claude");
    expect(second).not.toHaveAttribute("data-changed");
  });

  it("frames a kept output under its block with its run's time, the end marker hidden", () => {
    const kept = ["```python", "a = 1", "```", "", "```output", "1", "```", "", "| n |", "| --- |", "| 1 |", "", "<!-- end of output, ran 2026-12-06T23:05:41Z -->", "", "Mine", ""].join("\n");
    show(kept);
    expect(blocks.seen[0]).toMatchObject({ kept: true });
    const frame = screen.getByRole("group", { name: "Kept output" });
    expect(frame).toHaveTextContent(/^Kept output · ran \d{1,2} Dec 2026, \d\d:\d\d1 ?n ?1$/);
    expect(frame).toHaveAttribute("data-line", "5");
    expect(document.body).not.toHaveTextContent("end of output");
    expect(screen.getByText("Mine")).toBeInTheDocument();
  });

  it("a block without kept output isn't joined to anything", () => {
    show(note);
    expect(blocks.seen[0]).toMatchObject({ kept: false });
  });

  it("can't be written to without write rights", () => {
    show(note, { writable: false });
    expect(blocks.seen[0]).toMatchObject({ canWrite: false });
  });

  it("inside an embedded note it is plain code", () => {
    show(note, { nested: true });
    expect(screen.queryByTestId("python-block")).not.toBeInTheDocument();
    expect(screen.getByText("a = 1")).toBeInTheDocument();
  });

  it("outside the note shown (a presentation, a checkpoint) it is plain code", () => {
    show(note, { inNote: false });
    expect(screen.queryByTestId("python-block")).not.toBeInTheDocument();
    expect(screen.getByText("a = 1")).toBeInTheDocument();
  });
});

describe("what made a kept output, and whether it is out of date (ADR 0105)", () => {
  const keptWith = (code: string, marker: string) => ["```python", code, "```", "", "```output", "1", "```", "", marker, ""].join("\n");
  const marker = (code: string, read = "/Work/runs.csv@v1 this") =>
    `<!-- end of output, ran 2026-12-07T21:04:11Z, code ${codeHash(code)}, with Python 3.14.2 numpy 2.4.6, read ${read} -->`;
  const withVersions = (versions: [string, string][]) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["vault-versions", "Work"], new Map(versions));
    return client;
  };

  it("offers Info: what made it and what it read", async () => {
    show(keptWith("a = 1", marker("a = 1")), { client: withVersions([["/Work/runs.csv", "v1"]]) });
    const frame = screen.getByRole("group", { name: "Kept output" });
    const info = within(frame).getByRole("button", { name: "Info" });
    expect(info).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(info);
    expect(frame).toHaveTextContent("Made with Python 3.14.2, numpy 2.4.6");
    expect(frame).toHaveTextContent("Sources: runs.csv, this note's text");
    expect(screen.getByTitle("/Work/runs.csv @ v1")).toBeInTheDocument();
    expect(frame).not.toHaveTextContent("Out of date");
  });

  it("says when the code changed since the run", () => {
    show(keptWith("a = 2", marker("a = 1")), { client: withVersions([["/Work/runs.csv", "v1"]]) });
    expect(screen.getByRole("group", { name: "Kept output" })).toHaveTextContent("Out of date: the code changed since this run");
  });

  it("names a source that changed, or is gone", () => {
    show(keptWith("a = 1", marker("a = 1")), { client: withVersions([["/Work/runs.csv", "v2"]]) });
    expect(screen.getByRole("group", { name: "Kept output" })).toHaveTextContent("Out of date: runs.csv changed since this run");
    cleanup();
    show(keptWith("a = 1", marker("a = 1", "/Work/runs.csv@v1 /Work/Lab.md@v1")), { client: withVersions([["/Work/Lab.md", "v3"]]) });
    expect(screen.getByRole("group", { name: "Kept output" })).toHaveTextContent("Out of date: runs.csv and 1 more changed since this run");
  });

  it("compares nothing in an embedded note: its tables and sources aren't the note's shown", () => {
    show(keptWith("a = 2", marker("a = 1")), { nested: true, client: withVersions([["/Work/runs.csv", "v2"]]) });
    expect(screen.getByRole("group", { name: "Kept output" })).not.toHaveTextContent("Out of date");
  });

  it("compares no source until the vault's versions are read", () => {
    show(keptWith("a = 1", marker("a = 1")), { client: new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } }) });
    expect(screen.getByRole("group", { name: "Kept output" })).not.toHaveTextContent("Out of date");
  });

  it("a marker from before says neither", () => {
    show(keptWith("a = 1", "<!-- end of output, ran 2026-12-06T23:05:41Z -->"));
    const frame = screen.getByRole("group", { name: "Kept output" });
    expect(within(frame).queryByRole("button", { name: "Info" })).not.toBeInTheDocument();
    expect(frame).not.toHaveTextContent("Out of date");
  });
});

describe("output-only blocks (ADR 0106)", () => {
  const only = ["```python output", "a = 1", "```", "", "```output", "1", "```", "", "<!-- end of output -->", ""].join("\n");

  it("are marked so where they run", () => {
    show(only);
    expect(blocks.seen[0]).toMatchObject({ outputOnly: true, kept: true });
    show(note);
    expect(blocks.seen.at(-1)).toMatchObject({ outputOnly: false });
  });

  it("fold their code where they don't run, and leave it out of print", () => {
    show(only, { nested: true });
    expect(screen.queryByTestId("python-block")).not.toBeInTheDocument();
    const code = screen.getByText("a = 1");
    expect(code.closest("details")).not.toHaveAttribute("open");
    expect(code.closest("[data-output-only]")).toHaveClass("print:hidden");
    expect(screen.getByRole("group", { name: "Kept output" })).toHaveTextContent("1");
  });
});
