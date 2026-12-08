// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { splitFrontmatter } from "../note/properties";
import { NoteQuery } from "../queries/noteQuery";
import type { FromWorker } from "./protocol";

type Result = "done" | "stopped" | "failed";
/** The note's session as a queue, its first run the current one: as the real one, but no Worker. */
const fake = vi.hoisted(() => {
  type Run = { code: string; frontmatter: unknown; on(m: unknown): void; end(r: string): void };
  const runs: Run[] = [];
  const state = { loaded: false, worker: false };
  const listeners = new Set<() => void>();
  const setWorker = (on: boolean) => {
    if (state.worker === on) return;
    state.worker = on;
    for (const l of [...listeners]) l();
  };
  const turn = (r: Run) => {
    setWorker(true);
    r.on({ kind: "started", loading: !state.loaded });
  };
  const session = {
    run: (code: string, frontmatter: unknown, on: (m: unknown) => void) =>
      new Promise<string>((end) => {
        const r = { code, frontmatter, on, end };
        runs.push(r);
        if (runs.length === 1) turn(r);
      }),
    stop: () => {
      state.loaded = false;
      setWorker(false);
      for (const r of runs.splice(0)) r.end("stopped");
    },
    restart: () => session.stop(),
    state: () => (runs.length === 0 ? "idle" : state.loaded ? "running" : "loading"),
    alive: () => state.worker,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    dispose: () => {},
  };
  /** Ends the current run; the next one's turn comes. */
  const finish = (r: string) => {
    runs.shift()!.end(r);
    if (runs[0]) turn(runs[0]);
  };
  return { runs, state, session, finish, release: { count: 0 } };
});

vi.mock("./session", async (actual) => ({
  ...(await actual<typeof import("./session")>()),
  sessionFor: () => ({ session: fake.session, release: () => fake.release.count++ }),
}));

const { default: PythonBlock } = await import("./PythonBlock");
const { MEMORY, MISMATCH } = await import("./session");
const { useAnnouncer } = await import("./PythonBar");
const { tracebackTail } = await import("./PythonBlock");
const { codeHash } = await import("./provenance");
const { closeHandoff, useHandoffDialog } = await import("../handoff/store");

/** Sends `m` to the current run, as the Worker would. */
const emit = (m: Exclude<FromWorker, { call: string }>) =>
  act(() => {
    if (m.kind === "loaded") fake.state.loaded = true;
    fake.runs[0]!.on(m);
  });
/** Ends the current run. */
const end = async (r: Result) => {
  await act(async () => fake.finish(r));
};

function show({ enabled = true, canWrite = true, onKeep = vi.fn(), code = "1 / 0\n" }: { enabled?: boolean; canWrite?: boolean; onKeep?: () => void; code?: string } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["session"], { pythonEnabled: enabled });
  return render(
    <QueryClientProvider client={client}>
      <PythonBlock code={code} notePath="/Work/Budget.md" number={1} end={42} canWrite={canWrite} onKeep={onKeep} />
    </QueryClientProvider>,
  );
}

/** A browser that runs module Workers: reading the options' `type` is how a browser says it knows them. */
class ModuleWorker {
  constructor(_url: string, options?: WorkerOptions) {
    void options?.type;
    throw new SyntaxError("Invalid URL");
  }
}

beforeEach(() => {
  fake.runs.length = 0;
  fake.state.loaded = false;
  fake.state.worker = false;
  vi.stubGlobal("Worker", ModuleWorker);
  for (const name of ["createObjectURL", "revokeObjectURL"] as const) {
    if (!(name in URL)) Object.defineProperty(URL, name, { value: () => undefined, configurable: true, writable: true });
  }
  let n = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:http://localhost/figure-${++n}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const live = () => screen.getByRole("status");
const run = () => screen.getByRole("button", { name: /^(Run|Stop)$/ });

describe("a python block in Read mode", () => {
  it("shows Run, and no preview line", () => {
    show();
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
    expect(screen.queryByText(/Preview/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Tell us what you need" })).not.toBeInTheDocument();
    expect(document.querySelector("code.language-python")).toHaveTextContent("1 / 0");
    expect(screen.queryByRole("button", { name: "Restart" })).not.toBeInTheDocument();
  });

  it("folds the code until it is opened, and keeps the choice on this device", async () => {
    const user = userEvent.setup();
    localStorage.clear();
    show({ code: "a = 1\nb = 2\n" });
    const fold = screen.getByRole("button", { name: /^Code/ });
    expect(fold).toHaveTextContent("Code3 lines");
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector("pre")).not.toBeVisible();
    await user.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(document.querySelector("pre")).toBeVisible();
    cleanup();
    show({ code: "a = 1\nb = 2\n" });
    expect(screen.getByRole("button", { name: /^Code/ })).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: /^Code/ }));
    expect(localStorage.length).toBe(0);
  });

  it("Run all runs the block through its bar, and hears how it ended", async () => {
    const { runAll } = await import("./runAll");
    show();
    let all!: Promise<void>;
    act(() => void (all = runAll("/Work/Budget.md")));
    await waitFor(() => expect(run()).toHaveTextContent("Stop"));
    emit({ kind: "loaded" });
    emit({ kind: "done", ms: 5 });
    await end("done");
    await act(() => all);
    expect(run()).toHaveTextContent("Run");
  });

  it("says when the output's run ended", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "1" });
    emit({ kind: "done", ms: 3 });
    await end("done");
    expect(screen.getByText(/^Ran \d{1,2} \w{3} \d{4}, \d\d:\d\d$/)).toBeInTheDocument();
  });

  it("highlights the code: a keyword gets a highlight class", async () => {
    show({ code: "import math\nmath.pi  # a circle\n" });
    expect(await screen.findByText("import")).toHaveClass("tok-keyword");
    expect(screen.getByText("# a circle")).toHaveClass("tok-comment");
    expect(document.querySelector("code.language-python")).toHaveTextContent("import math math.pi # a circle", { normalizeWhitespace: true });
  });

  it("Run becomes Stop while running and back", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    expect(run()).toHaveAccessibleName("Stop");
    emit({ kind: "loaded" });
    emit({ kind: "done", ms: 5 });
    await end("done");
    expect(run()).toHaveAccessibleName("Run");
  });

  it("Stop stops the note's Python and says the variables are gone", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    await user.click(run());
    expect(run()).toHaveAccessibleName("Run");
    expect(screen.getAllByText("Python was stopped: variables are gone.").length).toBeGreaterThan(0);
    expect(live()).toHaveTextContent("Stopped");
  });

  it("the live region says Loading, Running, Finished in 0.8 s", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(live()).toHaveAttribute("aria-live", "polite");
    await user.click(run());
    expect(live()).toHaveTextContent("Loading Python…");
    expect(screen.getByText("Loading Python (30 MB, once)…")).toBeInTheDocument();
    emit({ kind: "loaded" });
    expect(live()).toHaveTextContent("Running");
    emit({ kind: "done", ms: 800 });
    await end("done");
    expect(live()).toHaveTextContent("Finished in 0.8 s");
    expect(screen.getByText("0.8 s")).toBeInTheDocument();
  });

  it("a later run goes straight to Running", async () => {
    const user = userEvent.setup();
    fake.state.loaded = true;
    show();
    await user.click(run());
    expect(live()).toHaveTextContent("Running");
    expect(screen.getByText(/^Running…/)).toBeInTheDocument();
  });

  it("a failure says Failed: ZeroDivisionError and shows the traceback", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    const traceback = 'Traceback (most recent call last):\n  File "<block>", line 1, in <module>\nZeroDivisionError: division by zero\n';
    emit({ kind: "error", traceback });
    emit({ kind: "done", ms: 3 });
    await end("failed");
    expect(live()).toHaveTextContent("Failed: ZeroDivisionError");
    const output = screen.getByRole("group", { name: "Output of the block" });
    expect(within(output).getByText(/ZeroDivisionError: division by zero/)).toBeInTheDocument();
  });

  it("running out of memory says so", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "error", traceback: MEMORY });
    await end("failed");
    expect(live()).toHaveTextContent(MEMORY);
  });

  it("stderr is labelled", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "out", stream: "stdout", text: "fine\n" });
    emit({ kind: "out", stream: "stderr", text: "careful\n" });
    const output = screen.getByRole("group", { name: "Output of the block" });
    expect(within(output).getByText("stderr")).toBeInTheDocument();
    expect(within(output).getByText("careful")).toBeInTheDocument();
    expect(within(output).getAllByText("stderr")).toHaveLength(1);
  });

  it("a table is a table with a caption and header cells", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({
      kind: "table",
      frame: { columns: [{ name: "Day", kind: "number", values: [1, 2] }, { name: "Spent", kind: "number", values: [400.5, null] }, { name: "Paid", kind: "bool", values: [true, false] }] },
      total: 2,
      totalColumns: 3,
    });
    const table = screen.getByRole("table", { name: "Table 1 of the block, 2 rows" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Day", "Spent", "Paid"]);
    expect(within(table).getAllByRole("cell").map((c) => c.textContent)).toEqual(["1", "400.5", "True", "2", "", "False"]);
    expect(screen.queryByText(/^Showing/)).not.toBeInTheDocument();
  });

  it("a table over 1,000 rows says Showing 1,000 of N rows", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    const values = Array.from({ length: 1000 }, (_, i) => i);
    emit({ kind: "table", frame: { columns: [{ name: "n", kind: "number", values }] }, total: 52340, totalColumns: 1 });
    expect(screen.getByRole("table", { name: "Table 1 of the block, 52,340 rows" })).toBeInTheDocument();
    expect(screen.getByText("Showing 1,000 of 52,340 rows")).toBeInTheDocument();
    const columns = Array.from({ length: 50 }, (_, i) => ({ name: `c${i}`, kind: "number" as const, values: [i] }));
    emit({ kind: "table", frame: { columns }, total: 1, totalColumns: 60 });
    expect(screen.getByText("Showing 50 of 60 columns")).toBeInTheDocument();
    emit({ kind: "table", frame: { columns: columns.map((c) => ({ ...c, values: values })) }, total: 52340, totalColumns: 60 });
    expect(screen.getByText("Showing 1,000 of 52,340 rows and 50 of 60 columns")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Table 3 of the block, 52,340 rows" })).toBeInTheDocument();
  });

  it("a named index is a header cell of its row", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "table", frame: { index: "Day", columns: [{ name: "Day", kind: "text", values: ["Mon"] }, { name: "Spent", kind: "number", values: [3] }] }, total: 1, totalColumns: 2 });
    expect(screen.getByRole("rowheader", { name: "Mon" })).toBeInTheDocument();
  });

  it("a figure is an image from a blob URL with its text as a visible caption, said once; revoked when cleared", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "figure", png: new Uint8Array([137, 80, 78, 71]).buffer, alt: "Figure 1: Spent by Day" });
    emit({ kind: "done", ms: 3 });
    await end("done");
    // What Keep output writes as the image's text is what the reader sees under it; the figure is named by its caption,
    // and the image itself says nothing more, so a screen reader reads the text once.
    const figure = screen.getByRole("figure", { name: "Figure 1: Spent by Day" });
    expect(within(figure).getByText("Figure 1: Spent by Day")).toBeVisible();
    const img = figure.querySelector("img")!;
    expect(img).toHaveAttribute("alt", "");
    expect(img).toHaveAttribute("src", "blob:http://localhost/figure-1");
    expect((vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob).type).toBe("image/png");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("figure")).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/figure-1");
  });

  it("a figure's URL is revoked when the block goes", async () => {
    const user = userEvent.setup();
    const { unmount } = show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "figure", png: new ArrayBuffer(4), alt: "Figure 1 of the block, without a title" });
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/figure-1");
    expect(fake.release.count).toBeGreaterThan(0);
  });

  it("text with Markdown or HTML stays text", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "out", stream: "stdout", text: "<b>bold</b> **strong** [link](https://example.org)" });
    emit({ kind: "value", text: "<img src=x onerror=alert(1)>" });
    const output = screen.getByRole("group", { name: "Output of the block" });
    expect(output.querySelector("b, strong, a, img")).toBeNull();
    expect(within(output).getByText("<b>bold</b> **strong** [link](https://example.org)")).toBeInTheDocument();
    expect(within(output).getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
  });

  it("switched off shows code and the switched-off line", () => {
    show({ enabled: false });
    expect(document.querySelector("code.language-python")).toHaveTextContent("1 / 0");
    expect(screen.getByText("Python isn't available here: switched off on this server.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run" })).not.toBeInTheDocument();
  });

  it("without WebAssembly shows the can't-run line", () => {
    vi.stubGlobal("WebAssembly", undefined);
    show();
    expect(screen.getByText("Python isn't available here: this browser can't run it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run" })).not.toBeInTheDocument();
  });

  it("without module Workers shows the can't-run line", () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new SyntaxError("Invalid URL");
        }
      },
    );
    show();
    expect(screen.getByText("Python isn't available here: this browser can't run it.")).toBeInTheDocument();
  });

  it("Python that can't start here says why where the can't-run line goes", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "unavailable", message: MISMATCH });
    await end("failed");
    expect(screen.getByText(`Python isn't available here: ${MISMATCH}`)).toBeInTheDocument();
    expect(live()).toHaveTextContent(MISMATCH);
  });

  it("focus stays on the Run/Stop button through a run", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    const button = run();
    expect(button).toHaveFocus();
    emit({ kind: "loaded" });
    emit({ kind: "out", stream: "stdout", text: "x" });
    emit({ kind: "done", ms: 3 });
    await end("done");
    expect(run()).toBe(button);
    expect(button).toHaveFocus();
  });

  it("Restart appears after a run and ends the note's Python", async () => {
    const user = userEvent.setup();
    const restart = vi.spyOn(fake.session, "restart");
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "done", ms: 3 });
    await end("done");
    await user.click(screen.getByRole("button", { name: "Restart" }));
    expect(restart).toHaveBeenCalled();
    expect(screen.getByText("Python was stopped: variables are gone.")).toBeInTheDocument();
    expect(live()).toHaveTextContent("Stopped");
    // The note has no Python now: Restart goes, and focus moves to Run rather than to nowhere.
    expect(screen.queryByRole("button", { name: "Restart" })).not.toBeInTheDocument();
    expect(run()).toHaveFocus();
  });

  it("two blocks of a note share its Python: the second waits for the first, then runs", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(["session"], { pythonEnabled: true });
    render(
      <QueryClientProvider client={client}>
        <PythonBlock code="a = 1" notePath="/Work/Budget.md" number={1} end={10} canWrite />
        <PythonBlock code="a" notePath="/Work/Budget.md" number={2} end={20} canWrite />
      </QueryClientProvider>,
    );
    const [first, second] = screen.getAllByRole("region");
    const button = (b: HTMLElement) => within(b).getByRole("button", { name: /^(Run|Stop)$/ });
    const status = (b: HTMLElement) => within(b).getByRole("status");
    await user.click(button(first!));
    expect(status(first!)).toHaveTextContent("Loading Python…");
    // The Python the first block started is the note's: the second block can restart it too.
    expect(within(second!).getByRole("button", { name: "Restart" })).toBeInTheDocument();
    await user.click(button(second!));
    expect(button(second!)).toHaveAccessibleName("Stop");
    expect(status(second!)).toHaveTextContent("Waiting");
    expect(within(second!).getByText("Waiting for the block before…")).toBeInTheDocument();
    emit({ kind: "loaded" });
    expect(status(first!)).toHaveTextContent("Running");
    expect(status(second!)).toHaveTextContent("Waiting");
    emit({ kind: "done", ms: 800 });
    await end("done");
    expect(status(first!)).toHaveTextContent("Finished in 0.8 s");
    expect(status(second!)).toHaveTextContent("Running");
    expect(within(second!).getByText("Running… 0 s")).toBeInTheDocument();
    expect(fake.runs[0]!.code).toBe("a");
  });

  it("the same sentence said twice is said again: cleared, then set", async () => {
    const { result } = renderHook(() => useAnnouncer());
    act(() => result.current[1]("Stopped"));
    expect(result.current[0]).toBe("Stopped");
    act(() => result.current[1]("Stopped"));
    expect(result.current[0]).toBe("");
    await vi.waitFor(() => expect(result.current[0]).toBe("Stopped"));
    act(() => result.current[1]("Running"));
    expect(result.current[0]).toBe("Running");
  });

  it("Keep output and Clear wait for the run to end", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "1" });
    expect(within(screen.getByRole("group", { name: "Output of the block" })).getByText("1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Keep output" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
    await end("done");
    expect(screen.getByRole("button", { name: "Keep output" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
  });

  it("Keep output only with write rights", async () => {
    const user = userEvent.setup();
    const onKeep = vi.fn();
    show({ onKeep });
    expect(screen.queryByRole("button", { name: "Keep output" })).not.toBeInTheDocument();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "1234.5" });
    emit({ kind: "done", ms: 3 });
    await end("done");
    await user.click(screen.getByRole("button", { name: "Keep output" }));
    expect(onKeep).toHaveBeenCalledWith([{ kind: "text", stream: "value", text: "1234.5" }], expect.any(Date), expect.objectContaining({ read: [] }));
    cleanup();
    show({ canWrite: false });
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "1234.5" });
    await end("done");
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Keep output" })).not.toBeInTheDocument();
  });

  it("runs the block's code with the note's front matter", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(["session"], { pythonEnabled: true });
    const content = "---\ntitle: Budget\ntags: [money]\n---\n```python\n1 / 0\n```\n";
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <NoteQuery path="/Work/Budget.md" content={content} body={splitFrontmatter(content).body} inUrl={false}>
            <PythonBlock code={"1 / 0\n"} notePath="/Work/Budget.md" number={1} end={42} canWrite />
          </NoteQuery>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await user.click(run());
    expect(fake.runs[0]).toMatchObject({ code: "1 / 0\n", frontmatter: { title: "Budget", tags: ["money"] } });
  });
});

describe("Keep output's answer", () => {
  it("says how the keep came out, disables the button meanwhile, and goes with Clear", async () => {
    const user = userEvent.setup();
    let finish!: (said: string) => void;
    const onKeep = vi.fn(() => new Promise<string>((r) => (finish = r)));
    show({ onKeep });
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "1" });
    await end("done");
    await user.click(screen.getByRole("button", { name: "Keep output" }));
    expect(screen.getByRole("button", { name: "Keep output" })).toHaveAttribute("aria-disabled", "true");
    // Pressed again meanwhile, it keeps nothing twice.
    await user.click(screen.getByRole("button", { name: "Keep output" }));
    expect(onKeep).toHaveBeenCalledTimes(1);
    await act(async () => finish("Output kept below the block."));
    expect(screen.getAllByText("Output kept below the block.")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Keep output" })).not.toHaveAttribute("aria-disabled", "true");
    // One live region in the block, and the sentence goes through it.
    expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
    expect(live()).toHaveTextContent("Output kept below the block.");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    // The output is gone, and its sentence with it (the live region said it once).
    expect(screen.queryByRole("group", { name: "Output of the block" })).not.toBeInTheDocument();
  });

  it("a late answer after Clear or a new run is not shown", async () => {
    const user = userEvent.setup();
    let finish!: (said: string) => void;
    const onKeep = vi.fn(() => new Promise<string>((r) => (finish = r)));
    show({ onKeep });
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "1" });
    await end("done");
    await user.click(screen.getByRole("button", { name: "Keep output" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await act(async () => finish("Output kept below the block."));
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "2" });
    await end("done");
    expect(screen.queryAllByText("Output kept below the block.")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Keep output" })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("a keep that fails says so and Keep output can be pressed again", async () => {
    const user = userEvent.setup();
    const onKeep = vi.fn(() => Promise.reject(new Error("boom")));
    show({ onKeep });
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "1" });
    await end("done");
    await user.click(screen.getByRole("button", { name: "Keep output" }));
    await waitFor(() => expect(screen.getAllByText("Couldn't keep the output. Try again.")).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Keep output" })).not.toHaveAttribute("aria-disabled", "true");
  });
});

describe("what made a run (kept output and runs spec §2)", () => {
  it("Keep output hands on the hash of the code that ran, the stack and what the run read", async () => {
    const user = userEvent.setup();
    const onKeep = vi.fn();
    show({ onKeep, code: "x = 1" });
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "1" });
    act(() => fake.runs[0]!.on({ kind: "sources", sources: [{ kind: "read", path: "/Work/runs.csv", version: "v1" }] }));
    emit({ kind: "done", ms: 3 });
    await end("done");
    await user.click(screen.getByRole("button", { name: "Keep output" }));
    expect(onKeep).toHaveBeenCalledWith([{ kind: "text", stream: "value", text: "1" }], expect.any(Date), {
      code: codeHash("x = 1"),
      with: __PYODIDE_STACK__,
      read: [{ kind: "read", path: "/Work/runs.csv", version: "v1" }],
    });
    expect(__PYODIDE_STACK__.map(([name]) => name).slice(0, 2)).toEqual(["Python", "Pyodide"]);
  });
});

describe("an output-only block (ADR 0106)", () => {
  it("says so on its fold line, and leaves its code out of print", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(["session"], { pythonEnabled: true });
    render(
      <QueryClientProvider client={client}>
        <PythonBlock code="x = 1" notePath="/Work/Budget.md" number={1} end={42} canWrite outputOnly />
      </QueryClientProvider>,
    );
    const fold = screen.getByRole("button", { name: /Code/ });
    expect(fold).toHaveTextContent("Code1 line· output only");
    expect(fold).toHaveClass("print:hidden");
    expect(document.querySelector("pre")).toHaveClass("print:hidden");
  });
});

describe("Hand a failed block to the agent (kept output and runs spec §6)", () => {
  it("offers the hand-off with the block and the traceback's end, after a failure only", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "ok" });
    emit({ kind: "done", ms: 3 });
    await end("done");
    expect(screen.queryByRole("button", { name: "Hand to agent…" })).not.toBeInTheDocument();
    await user.click(run());
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n");
    emit({ kind: "error", traceback: `Traceback (most recent call last):\n${lines}\nZeroDivisionError: division by zero\n` });
    emit({ kind: "done", ms: 3 });
    await end("failed");
    await user.click(screen.getByRole("button", { name: "Hand to agent…" }));
    const { path, suggestion } = useHandoffDialog.getState();
    expect(path).toBe("/Work/Budget.md");
    expect(suggestion).toContain("Python block 1 fails.");
    expect(suggestion).toContain("```\nline 6\nline 7");
    expect(suggestion).toContain("line 12\nZeroDivisionError: division by zero\n```");
    expect(suggestion).not.toContain("line 5\n");
    act(() => closeHandoff());
  });

  it("not without write rights", async () => {
    const user = userEvent.setup();
    show({ canWrite: false });
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "error", traceback: "ZeroDivisionError: x" });
    await end("failed");
    expect(screen.queryByRole("button", { name: "Hand to agent…" })).not.toBeInTheDocument();
  });

  it("cuts long lines of the traceback", () => {
    expect(tracebackTail(`a\n${"x".repeat(250)}`)).toBe(`a\n${"x".repeat(200)}…`);
  });
});

describe("keys in Read mode (kept output and runs spec §7)", () => {
  function two() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(["session"], { pythonEnabled: true });
    return render(
      <QueryClientProvider client={client}>
        <div data-note-view>
          <PythonBlock code="a = 1" notePath="/Work/Budget.md" number={1} end={10} canWrite />
          <PythonBlock code="b = 2" notePath="/Work/Budget.md" number={2} end={20} canWrite />
        </div>
      </QueryClientProvider>,
    );
  }
  const block = (n: number) => within(screen.getByRole("region", { name: `Python block ${n}` }));

  it("Shift+Enter runs the block and moves to the next block's Run", async () => {
    const user = userEvent.setup();
    two();
    block(1).getByRole("button", { name: /Code/ }).focus();
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    expect(fake.runs.map((r) => r.code)).toEqual(["a = 1"]);
    expect(block(2).getByRole("button", { name: "Run" })).toHaveFocus();
  });

  it("Ctrl+Enter runs it in place, and neither runs a block that is running", async () => {
    const user = userEvent.setup();
    two();
    const fold = block(2).getByRole("button", { name: /Code/ });
    fold.focus();
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(fake.runs.map((r) => r.code)).toEqual(["b = 2"]);
    expect(fold).toHaveFocus();
    // The fold line didn't toggle: the key was the block's.
    expect(fold).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(fake.runs).toHaveLength(1);
  });

  it("a plain Enter is the focused button's", async () => {
    const user = userEvent.setup();
    two();
    const fold = block(1).getByRole("button", { name: /Code/ });
    fold.focus();
    await user.keyboard("{Enter}");
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(fake.runs).toHaveLength(0);
  });
});

describe("a block's parameters as controls (ADR 0141)", () => {
  const code = 'shape = "sine"  # @param ["sine", "square"]\nf = 300  # @param {type:"slider", min:10, max:600, step:10}\nprint(shape, f)';

  function withParams(canWrite: boolean, onParam = vi.fn(async (_line: number, _was: string, _now: string) => "")) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(["session"], { pythonEnabled: true });
    render(
      <QueryClientProvider client={client}>
        <PythonBlock code={code} notePath="/Work/Signal.md" number={1} start={0} end={42} canWrite={canWrite} onParam={onParam} />
      </QueryClientProvider>,
    );
    return onParam;
  }

  it("writes a changed value into its line and runs the block with it", async () => {
    const onParam = withParams(true);
    await userEvent.selectOptions(screen.getByRole("combobox"), "square");
    expect(onParam).toHaveBeenCalledWith(0, 'shape = "sine"  # @param ["sine", "square"]', 'shape = "square"  # @param ["sine", "square"]');
    expect(fake.runs[0]!.code).toContain('shape = "square"');
    expect(screen.queryByText("Not saved")).toBeNull();
  });

  it("takes a slider's value once it is let go", async () => {
    const onParam = withParams(true);
    const slider = screen.getByRole("slider", { name: "f" });
    fireEvent.change(slider, { target: { value: "300" } });
    fireEvent.change(slider, { target: { value: "310" } });
    expect(screen.getByText("310")).toBeTruthy();
    expect(onParam).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider);
    await waitFor(() => expect(onParam).toHaveBeenCalledTimes(1));
    expect(onParam.mock.calls[0]![2]).toMatch(/^f = 310 /);
  });

  it("runs a reader's value in their browser only, and says it isn't saved", async () => {
    const onParam = withParams(false);
    await userEvent.selectOptions(screen.getByRole("combobox"), "square");
    expect(onParam).not.toHaveBeenCalled();
    expect(fake.runs[0]!.code).toContain('shape = "square"');
    expect(screen.getByText("Not saved")).toBeTruthy();
  });
});
