// SPDX-License-Identifier: AGPL-3.0-or-later
import { EditorView } from "@codemirror/view";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FromWorker } from "./protocol";

/** The note's session, its runs kept to look at and answer: as the real one, but no Worker. */
const fake = vi.hoisted(() => {
  const runs: { code: string; on(m: unknown): void; end(r: string): void }[] = [];
  const session = {
    run: (code: string, _frontmatter: unknown, on: (m: unknown) => void) =>
      new Promise<string>((end) => {
        runs.push({ code, on, end });
        on({ kind: "started", loading: false });
      }),
    stop: () => {
      for (const r of runs.splice(0)) r.end("stopped");
    },
    restart: () => session.stop(),
    state: () => (runs.length === 0 ? "idle" : "running"),
    alive: () => runs.length > 0,
    subscribe: () => () => {},
    dispose: () => {},
  };
  return { runs, session };
});

vi.mock("./session", async (actual) => ({
  ...(await actual<typeof import("./session")>()),
  sessionFor: () => ({ session: fake.session, release: () => {} }),
}));

const { blockAt } = await import("../note/blocks/blockAt");
const { kindOf, useBlockEditor } = await import("../note/blocks/BlockOverlay");

/** A browser that runs module Workers: reading the options' `type` is how a browser says it knows them. */
class ModuleWorker {
  constructor(_url: string, options?: WorkerOptions) {
    void options?.type;
    throw new SyntaxError("Invalid URL");
  }
}

// user-event's key events carry no keyCode, which a browser's do and CodeMirror reads for Tab in tab focus mode.
const withKeyCode = (e: KeyboardEvent) => {
  if (e.key === "Tab") Object.defineProperty(e, "keyCode", { value: 9 });
};

beforeEach(() => {
  document.addEventListener("keydown", withKeyCode, true);
  fake.runs.length = 0;
  vi.stubGlobal("Worker", ModuleWorker);
});

afterEach(() => {
  document.removeEventListener("keydown", withKeyCode, true);
  cleanup();
  vi.unstubAllGlobals();
});

/** A textarea and a button that opens the block at its caret, as Alt+Enter does. */
function Harness({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const editor = useBlockEditor(textarea, setValue, "Budget", "/Work/Budget.md");
  const open = () => {
    const area = textarea.current!;
    const block = blockAt(area.value, area.selectionStart, area.selectionEnd)!;
    editor.edit(kindOf(block), block);
  };
  return (
    <>
      <textarea aria-label="Markdown source" ref={textarea} value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={open}>
        Edit
      </button>
      {editor.overlay}
    </>
  );
}

const note = "Before\n\n> ```python\n> x = 1\n> print(x)\n> ```\n\nAfter";

async function open(text = note, caret = 22) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["session"], { pythonEnabled: true });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Harness initial={text} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const area = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Markdown source" });
  area.focus();
  area.setSelectionRange(caret, caret);
  await userEvent.click(screen.getByRole("button", { name: "Edit" }));
  const code = await screen.findByRole("textbox", { name: "Python code (Ctrl+M makes Tab move focus)" });
  return { area, code, view: EditorView.findFromDOM(code)! };
}

/** Puts `text` in place of the editor's code, as typing it would. */
const type = (view: EditorView, text: string) => act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }));

describe("the python block editor", () => {
  it("the caret in a python block opens the Python editor", async () => {
    const { code } = await open();
    expect(screen.getByRole("dialog", { name: "Python" })).toBeInTheDocument();
    expect(code).toHaveTextContent("x = 1print(x)");
    expect(code).toHaveFocus();
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("Done writes only the code between the fences", async () => {
    const { area, view } = await open();
    type(view, "y = 2\nprint(y)");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(area.value).toBe("Before\n\n> ```python\n> y = 2\n> print(y)\n> ```\n\nAfter");
  });

  it("Done without a change keeps the note as it was", async () => {
    const { area } = await open();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(area.value).toBe(note);
  });

  it("Esc reaches the overlay", async () => {
    const { code, view } = await open();
    type(view, "y = 2");
    code.focus();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Discard your changes to this Python block?" })).toBeInTheDocument();
  });

  it("in tab focus mode, Shift+Tab goes back to the control before the editor, Tab on to the one after", async () => {
    const { code } = await open();
    expect(code).toHaveFocus();
    await userEvent.keyboard("{Control>}m{/Control}");
    expect(code).toHaveFocus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(screen.getByRole("link", { name: "Tell us what you need" })).toHaveFocus();
    code.focus();
    await userEvent.keyboard("{Tab}");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("Ctrl+Enter in the editor is Done", async () => {
    const { area, code, view } = await open();
    type(view, "z = 3");
    code.focus();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(area.value).toBe("Before\n\n> ```python\n> z = 3\n> ```\n\nAfter");
  });

  it("the editor runs the block and shows output without Keep output", async () => {
    const { code, view } = await open();
    type(view, "print(2)");
    code.focus();
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    expect(fake.runs.map((r) => r.code)).toEqual(["print(2)"]);
    await act(async () => {
      fake.runs[0].on({ kind: "out", stream: "stdout", text: "2\n" } satisfies FromWorker);
      fake.runs[0].on({ kind: "done", ms: 5 } satisfies FromWorker);
      fake.runs.shift()!.end("done");
    });
    const output = screen.getByRole("group", { name: "Output of the block" });
    expect(within(output).getByText("2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Keep output" })).not.toBeInTheDocument();
    // Shift+Enter ran the block; it wrote no line break into the code.
    expect(view.state.doc.toString()).toBe("print(2)");
  });
});
