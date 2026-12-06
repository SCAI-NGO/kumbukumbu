// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRunner, RunnerContext } from "../queries/fakeRunner";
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

function show(content: string, { nested = false, inNote = true, writable = true, highlight = null }: { nested?: boolean; inNote?: boolean; writable?: boolean; highlight?: Highlight | null } = {}) {
  const { body } = splitFrontmatter(content);
  const view = <MarkdownView source={body} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} path={NOTE} nested={nested} highlight={highlight} />;
  render(
    <QueryClientProvider client={new QueryClient()}>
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
