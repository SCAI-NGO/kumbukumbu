// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { splitFrontmatter } from "../note/properties";
import { NoteQuery } from "../queries/noteQuery";
import type { FromWorker } from "./protocol";

type Result = "done" | "stopped" | "failed";
const fake = vi.hoisted(() => {
  const runs: { code: string; frontmatter: unknown; on(m: unknown): void; end(r: string): void }[] = [];
  const state = { now: "idle" as "idle" | "loading" | "running", loaded: false };
  const session = {
    run: (code: string, frontmatter: unknown, on: (m: unknown) => void) =>
      new Promise<string>((end) => {
        runs.push({ code, frontmatter, on, end });
        state.now = state.loaded ? "running" : "loading";
      }),
    stop: () => {
      state.now = "idle";
      state.loaded = false;
      for (const r of runs.splice(0)) r.end("stopped");
    },
    restart: () => session.stop(),
    state: () => state.now,
    dispose: () => {},
  };
  return { runs, state, session, release: { count: 0 } };
});

vi.mock("./session", async (actual) => ({
  ...(await actual<typeof import("./session")>()),
  sessionFor: () => ({ session: fake.session, release: () => fake.release.count++ }),
}));

const { default: PythonBlock } = await import("./PythonBlock");
const { MEMORY, MISMATCH } = await import("./session");

/** Sends `m` to the current run, as the Worker would. */
const emit = (m: Exclude<FromWorker, { call: string }>) =>
  act(() => {
    if (m.kind === "loaded") {
      fake.state.loaded = true;
      fake.state.now = "running";
    }
    fake.runs[0]!.on(m);
  });
/** Ends the current run. */
const end = async (r: Result) => {
  await act(async () => {
    fake.state.now = "idle";
    fake.runs.shift()!.end(r);
  });
};

function show({ enabled = true, canWrite = true, onKeep = vi.fn() }: { enabled?: boolean; canWrite?: boolean; onKeep?: () => void } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["session"], { pythonEnabled: enabled });
  return render(
    <QueryClientProvider client={client}>
      <PythonBlock code={"1 / 0\n"} notePath="/Work/Budget.md" number={1} end={42} canWrite={canWrite} onKeep={onKeep} />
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
  fake.state.now = "idle";
  fake.state.loaded = false;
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
  it("shows Run, the preview line and its link", () => {
    show();
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
    expect(screen.getByText(/Python runs in your browser\./)).toHaveTextContent("Preview. Python runs in your browser. Tell us what you need");
    expect(screen.getByRole("link", { name: "Tell us what you need" })).toHaveAttribute("href", "https://github.com/SCAI-NGO/kumbukumbu/issues");
    expect(screen.getByText("1 / 0")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restart" })).not.toBeInTheDocument();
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

  it("a figure is an img with its alt text from a blob URL, revoked when cleared", async () => {
    const user = userEvent.setup();
    show();
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "figure", png: new Uint8Array([137, 80, 78, 71]).buffer, alt: "Figure 1: Spent by Day" });
    emit({ kind: "done", ms: 3 });
    await end("done");
    const img = screen.getByRole("img", { name: "Figure 1: Spent by Day" });
    expect(img).toHaveAttribute("src", "blob:http://localhost/figure-1");
    expect((vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob).type).toBe("image/png");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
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
    expect(screen.getByText("1 / 0")).toBeInTheDocument();
    expect(screen.getByText("Python isn't available here: switched off on this server.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("without WebAssembly shows the can't-run line", () => {
    vi.stubGlobal("WebAssembly", undefined);
    show();
    expect(screen.getByText("Python isn't available here: this browser can't run it.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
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
    expect(screen.getAllByText("Python was stopped: variables are gone.").length).toBeGreaterThan(0);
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
    expect(onKeep).toHaveBeenCalledWith([{ kind: "text", stream: "value", text: "1234.5" }]);
    cleanup();
    show({ canWrite: false });
    await user.click(run());
    emit({ kind: "loaded" });
    emit({ kind: "value", text: "1234.5" });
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
