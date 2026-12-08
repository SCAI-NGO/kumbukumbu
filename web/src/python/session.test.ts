// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Answer, CUT } from "./protocol";
import type { Source } from "./provenance";
import { LEFT_OUT, MEMORY, MISMATCH, pngSize, pythonSession, readPyodideFiles, redraw, type RunMessage, sessionFor } from "./session";

class FakeWorker {
  posted: unknown[] = [];
  transfers: unknown[] = [];
  terminated = false;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  postMessage(m: unknown, transfer?: unknown) {
    this.posted.push(m);
    this.transfers.push(transfer);
  }
  terminate() {
    this.terminated = true;
  }
  /** Posts `m` as the Worker would: a message of a run carries the id of the run last sent, unless it has its own. */
  emit(m: unknown) {
    const run = (this.posted.filter((p) => (p as { kind?: string }).kind === "run").at(-1) as { run?: string } | undefined)?.run;
    const own = typeof m !== "object" || m === null || "run" in m || ["loaded", "unavailable"].includes((m as { kind?: string }).kind ?? "");
    this.onmessage?.({ data: own || run === undefined ? m : { ...m, run } } as MessageEvent);
  }
  fail() {
    this.onerror?.(new Event("error"));
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(
  answer: (call: unknown, read?: (s: Source) => void) => Promise<Answer> = async (c) => ({ id: (c as { id: number }).id, ok: "yes" }),
  files = vi.fn(async (): Promise<Record<string, ArrayBuffer>> => ({ "pyodide.asm.wasm": new ArrayBuffer(4) })),
  redrawIt = vi.fn(async (png: ArrayBuffer): Promise<ArrayBuffer | null> => png),
) {
  const workers: FakeWorker[] = [];
  const bridge = { answer: vi.fn(answer), cancel: vi.fn() };
  const session = pythonSession("/Work/n.md", {
    worker: () => {
      const w = new FakeWorker();
      workers.push(w);
      return w as unknown as Worker;
    },
    files,
    bridge,
    redraw: redrawIt,
  });
  return { session, workers, bridge, files, redraw: redrawIt };
}

describe("a note's Python session", () => {
  it("the first run loads, then runs", async () => {
    const { session, workers, files } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1 + 1", { title: "Sales" }, (m) => seen.push(m));
    expect(session.state()).toBe("loading");
    await tick();
    expect(workers).toHaveLength(1);
    expect(files).toHaveBeenCalledOnce();
    expect(workers[0].posted).toEqual([{ kind: "load", files: { "pyodide.asm.wasm": expect.any(ArrayBuffer) } }]);
    workers[0].emit({ kind: "loaded" });
    expect(session.state()).toBe("running");
    expect(workers[0].posted[1]).toEqual({ kind: "run", run: expect.any(String), code: "1 + 1", notePath: "/Work/n.md", frontmatter: { title: "Sales" } });
    workers[0].emit({ kind: "out", stream: "stdout", text: "hi\n" });
    workers[0].emit({ kind: "value", text: "2" });
    workers[0].emit({ kind: "done", ms: 12 });
    expect(await result).toBe("done");
    expect(seen).toEqual([{ kind: "started", loading: true }, { kind: "loaded" }, { kind: "out", stream: "stdout", text: "hi\n" }, { kind: "value", text: "2" }, { kind: "done", ms: 12 }]);
    expect(session.state()).toBe("idle");
    // Loaded once: the next run goes straight in.
    void session.run("2", {}, () => {});
    expect(workers).toHaveLength(1);
    expect(workers[0].posted[2]).toEqual({ kind: "run", run: expect.any(String), code: "2", notePath: "/Work/n.md", frontmatter: {} });
  });

  it("a second run waits for the first", async () => {
    const { session, workers } = setup();
    const first = session.run("a", {}, () => {});
    const secondSeen: RunMessage[] = [];
    const second = session.run("b", {}, (m) => secondSeen.push(m));
    expect(secondSeen).toEqual([]);
    await tick();
    workers[0].emit({ kind: "loaded" });
    expect(workers[0].posted.filter((m) => (m as { kind: string }).kind === "run")).toHaveLength(1);
    workers[0].emit({ kind: "error", traceback: "ZeroDivisionError" });
    workers[0].emit({ kind: "done", ms: 1 });
    expect(await first).toBe("failed");
    expect(workers[0].posted[2]).toMatchObject({ kind: "run", code: "b" });
    workers[0].emit({ kind: "done", ms: 1 });
    expect(await second).toBe("done");
    expect(secondSeen).toEqual([{ kind: "started", loading: false }, { kind: "done", ms: 1 }]);
  });

  it("a run whose turn comes after a stop loads Python again first", async () => {
    const { session, workers } = setup();
    const first = session.run("a", {}, () => {});
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ kind: "fatal" });
    expect(await first).toBe("failed");
    const seen: RunMessage[] = [];
    void session.run("b", {}, (m) => seen.push(m));
    expect(seen).toEqual([{ kind: "started", loading: true }]);
  });

  it("says whether the note has a Worker, and when that changes", async () => {
    const { session } = setup();
    const changed = vi.fn();
    const unsubscribe = session.subscribe(changed);
    expect(session.alive()).toBe(false);
    void session.run("a", {}, () => {});
    expect(session.alive()).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    session.restart();
    expect(session.alive()).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
    unsubscribe();
    void session.run("b", {}, () => {});
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("stop terminates and the next run loads again", async () => {
    const { session, workers, bridge } = setup();
    const first = session.run("while True: pass", {}, () => {});
    const queued = session.run("b", {}, () => {});
    await tick();
    workers[0].emit({ kind: "loaded" });
    session.stop();
    expect(await first).toBe("stopped");
    expect(await queued).toBe("stopped");
    expect(workers[0].terminated).toBe(true);
    expect(bridge.cancel).toHaveBeenCalled();
    expect(session.state()).toBe("idle");
    // Messages of the old Worker no longer count.
    workers[0].emit({ kind: "done", ms: 1 });
    const next = session.run("c", {}, () => {});
    await tick();
    expect(workers).toHaveLength(2);
    expect(workers[1].posted[0]).toMatchObject({ kind: "load" });
    workers[1].emit({ kind: "loaded" });
    workers[1].emit({ kind: "done", ms: 1 });
    expect(await next).toBe("done");
    session.restart();
    expect(workers[1].terminated).toBe(true);
  });

  it("a worker error ends the run as failed with the memory sentence", async () => {
    const { session, workers, bridge } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("x = [0] * 10**12", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].fail();
    expect(await result).toBe("failed");
    expect(MEMORY).toBe("Python stopped: it ran out of memory.");
    expect(seen.at(-1)).toEqual({ kind: "error", traceback: MEMORY });
    expect(workers[0].terminated).toBe(true);
    expect(bridge.cancel).toHaveBeenCalled();
    void session.run("1", {}, () => {});
    await tick();
    expect(workers).toHaveLength(2);
  });

  it("calls from the worker go to the bridge and back", async () => {
    let release = () => {};
    const { session, workers, bridge } = setup(
      (c) =>
        new Promise((resolve) => {
          release = () => resolve({ id: (c as { id: number }).id, ok: "late" });
        }),
    );
    const seen: RunMessage[] = [];
    void session.run("await kumbu.table(0)", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    const call = { id: 1, call: "table", args: { ref: 0 } };
    workers[0].emit(call);
    expect(bridge.answer).toHaveBeenCalledWith(call, expect.any(Function));
    expect(seen).toEqual([{ kind: "started", loading: true }, { kind: "loaded" }]);
    release();
    await tick();
    expect(workers[0].posted.at(-1)).toEqual({ id: 1, ok: "late" });

    // An answer that arrives after a Stop goes to the Worker that asked, never to the next one.
    workers[0].emit({ id: 2, call: "file", args: { path: "a.csv" } });
    session.stop();
    void session.run("2", {}, () => {});
    await tick();
    release();
    await tick();
    expect(workers[0].posted.at(-1)).toEqual({ id: 2, ok: "late" });
    expect(workers[1].posted).toEqual([{ kind: "load", files: expect.anything() }]);
  });

  it("hands the run what its calls read, each once, right before it is done (kept output and runs spec §2)", async () => {
    const { session, workers } = setup(async (c, read) => {
      const path = (c as { args: { path: string } }).args.path;
      read?.({ kind: "read", path, version: "v1" });
      return { id: (c as { id: number }).id, ok: "x" };
    });
    const seen: RunMessage[] = [];
    const result = session.run("…", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ id: 1, call: "file", args: { path: "/W/a.csv" } });
    workers[0].emit({ id: 2, call: "file", args: { path: "/W/b.csv" } });
    workers[0].emit({ id: 3, call: "file", args: { path: "/W/a.csv" } });
    await tick();
    workers[0].emit({ kind: "done", ms: 3 });
    await result;
    expect(seen.slice(-2)).toEqual([
      {
        kind: "sources",
        sources: [
          { kind: "read", path: "/W/a.csv", version: "v1" },
          { kind: "read", path: "/W/b.csv", version: "v1" },
        ],
      },
      { kind: "done", ms: 3 },
    ]);
  });

  it("a Worker can't send sources of its own", async () => {
    const { session, workers } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ kind: "sources", sources: [{ kind: "read", path: "/W/fake.md", version: "v" }] });
    workers[0].emit({ kind: "done", ms: 1 });
    await result;
    expect(seen.map((m) => ("kind" in m ? m.kind : "call"))).toEqual(["started", "loaded", "done"]);
  });

  it("a message out of shape is dropped", async () => {
    const { session, workers, bridge } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    for (const m of [
      null,
      "done",
      { kind: "html", text: "<b>" },
      { kind: "out", stream: "stdout", text: 3 },
      { kind: "table", frame: { columns: [{ name: "a", kind: "number", values: [{}] }] }, total: 1, totalColumns: 1 },
      { kind: "table", frame: { columns: [{ name: "a", kind: "number", values: [1] }] }, total: 1 },
      { kind: "table", frame: { columns: [{ name: "a", kind: "number", values: [1] }, { name: "b", kind: "number", values: [2] }] }, total: 1, totalColumns: 1 },
      { kind: "table", frame: { columns: [{ name: "a", kind: "number", values: [1] }] }, total: 1, totalColumns: 1.5 },
      { kind: "figure", png: "data:", alt: "x" },
      { id: -1, call: 5 },
    ]) {
      workers[0].emit(m);
    }
    workers[0].emit({ kind: "table", frame: { columns: [{ name: "a", kind: "number", values: [1, null] }] }, total: 2, totalColumns: 60 });
    workers[0].emit({ kind: "done", ms: 1 });
    expect(await result).toBe("done");
    expect(seen.map((m) => (m as { kind: string }).kind)).toEqual(["started", "loaded", "table", "done"]);
    expect(bridge.answer).not.toHaveBeenCalled();
  });

  it("a worker error before Python has loaded says it is unavailable", async () => {
    const { session, workers } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].fail();
    expect(await result).toBe("failed");
    expect(seen).toEqual([{ kind: "started", loading: true }, { kind: "unavailable", message: expect.any(String) }]);
    expect(workers[0].terminated).toBe(true);
  });

  it("a worker that can't start Pyodide ends the run as unavailable", async () => {
    const { session, workers } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "unavailable", message: "no wasm" });
    expect(await result).toBe("failed");
    expect(seen).toEqual([{ kind: "started", loading: true }, { kind: "unavailable", message: "no wasm" }]);
    expect(workers[0].terminated).toBe(true);
    void session.run("2", {}, () => {});
    await tick();
    expect(workers).toHaveLength(2);
  });

  it("files that can't be read end the run as unavailable", async () => {
    const { session, workers } = setup(undefined, vi.fn(async () => Promise.reject(new Error(MISMATCH))));
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    expect(await result).toBe("failed");
    expect(seen).toEqual([{ kind: "started", loading: true }, { kind: "unavailable", message: MISMATCH }]);
    expect(workers[0].terminated).toBe(true);
  });

  it("a fatal error ends the worker as an error event does", async () => {
    const { session, workers, bridge } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ kind: "fatal" });
    expect(await result).toBe("failed");
    expect(seen.at(-1)).toEqual({ kind: "error", traceback: MEMORY });
    expect(workers[0].terminated).toBe(true);
    expect(bridge.cancel).toHaveBeenCalled();
    void session.run("2", {}, () => {});
    await tick();
    expect(workers).toHaveLength(2);
  });

  it("the page bounds what a run sends", async () => {
    const { session, workers } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    const w = workers[0];
    w.emit({ kind: "loaded" });
    w.emit({ kind: "out", stream: "stdout", text: "x".repeat(1024 * 1024 - 2) });
    w.emit({ kind: "out", stream: "stdout", text: "abcd" });
    w.emit({ kind: "value", text: "more" });
    w.emit({ kind: "error", traceback: "late" });
    for (let i = 0; i < 21; i++) w.emit({ kind: "figure", png: new ArrayBuffer(8), alt: `Figure ${i + 1}` });
    const table = (total: number, rows = 2) => ({ kind: "table", frame: { columns: [{ name: "a", kind: "number", values: Array(rows).fill(1) }] }, total, totalColumns: 1 });
    w.emit(table(1));
    w.emit(table(2.5));
    w.emit(table(-1, 0));
    w.emit({ kind: "table", frame: { columns: [{ name: "a", kind: "number", values: [1] }, { name: "b", kind: "number", values: [] }] }, total: 1, totalColumns: 2 });
    for (let i = 0; i < 51; i++) w.emit(table(5));
    w.emit({ kind: "done", ms: 1 });
    expect(await result).toBe("failed");
    const texts = seen.filter((m) => "kind" in m && (m.kind === "out" || m.kind === "value" || m.kind === "error"));
    expect(texts).toEqual([
      { kind: "out", stream: "stdout", text: "x".repeat(1024 * 1024 - 2) },
      { kind: "out", stream: "stdout", text: "ab" },
      { kind: "out", stream: "stderr", text: CUT },
    ]);
    expect(seen.filter((m) => "kind" in m && m.kind === "figure")).toHaveLength(20);
    expect(seen.filter((m) => "kind" in m && m.kind === "table")).toHaveLength(50);
  });

  it("a figure over 10 MB is dropped", async () => {
    const { session, workers } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ kind: "figure", png: new ArrayBuffer(10 * 1024 * 1024 + 1), alt: "big" });
    workers[0].emit({ kind: "done", ms: 1 });
    await result;
    expect(seen.map((m) => ("kind" in m ? m.kind : "call"))).toEqual(["started", "loaded", "done"]);
  });

  it("a figure is shown as the page redrew it, its alt text cut to 300 characters", async () => {
    const drawn = new ArrayBuffer(5);
    const { session, workers, redraw: redrawIt } = setup(undefined, undefined, vi.fn(async () => drawn));
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    const sent = new ArrayBuffer(9);
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ kind: "figure", png: sent, alt: "Figure 1: " + "x".repeat(400) });
    workers[0].emit({ kind: "done", ms: 1 });
    await result;
    expect(redrawIt).toHaveBeenCalledWith(sent);
    expect(seen[2]).toEqual({ kind: "figure", png: drawn, alt: ("Figure 1: " + "x".repeat(400)).slice(0, 300) });
  });

  it("a figure the page can't draw is left out, said in its place; what came after it waits for it", async () => {
    let draw = (_: ArrayBuffer | null) => {};
    const { session, workers } = setup(undefined, undefined, vi.fn(() => new Promise<ArrayBuffer | null>((r) => (draw = r))));
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ kind: "figure", png: new ArrayBuffer(8), alt: "Figure 1" });
    workers[0].emit({ kind: "out", stream: "stdout", text: "after\n" });
    workers[0].emit({ kind: "done", ms: 1 });
    await tick();
    expect(seen.map((m) => ("kind" in m ? m.kind : "call"))).toEqual(["started", "loaded"]);
    expect(session.state()).toBe("running");
    draw(null);
    expect(await result).toBe("done");
    expect(seen.slice(2)).toEqual([{ kind: "out", stream: "stderr", text: LEFT_OUT }, { kind: "out", stream: "stdout", text: "after\n" }, { kind: "done", ms: 1 }]);
  });

  it("a figure still being drawn when the run stops is dropped", async () => {
    let draw = (_: ArrayBuffer | null) => {};
    const { session, workers } = setup(undefined, undefined, vi.fn(() => new Promise<ArrayBuffer | null>((r) => (draw = r))));
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ kind: "figure", png: new ArrayBuffer(8), alt: "Figure 1" });
    session.stop();
    expect(await result).toBe("stopped");
    const next: RunMessage[] = [];
    void session.run("2", {}, (m) => next.push(m));
    draw(new ArrayBuffer(4));
    await tick();
    expect(seen.map((m) => ("kind" in m ? m.kind : "call"))).toEqual(["started", "loaded"]);
    expect(next).toEqual([{ kind: "started", loading: true }]);
  });

  it("a run's tables hold at most 2 MB of text: a table past it is dropped", async () => {
    const { session, workers } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    const table = (cell: string, name = "a") => ({ kind: "table", frame: { columns: [{ name, kind: "text", values: [cell] }] }, total: 1, totalColumns: 1 });
    workers[0].emit(table("x".repeat(1024 * 1024)));
    workers[0].emit(table("y".repeat(1024 * 1024)));
    workers[0].emit(table("z", "n".repeat(1024 * 1024)));
    workers[0].emit({ kind: "table", frame: { columns: [{ name: "n", kind: "number", values: [1, 2] }] }, total: 2, totalColumns: 1 });
    workers[0].emit({ kind: "done", ms: 1 });
    await result;
    const tables = seen.filter((m) => "kind" in m && m.kind === "table") as { frame: { columns: { values: unknown[] }[] } }[];
    expect(tables.map((t) => t.frame.columns[0]!.values[0])).toEqual(["x".repeat(1024 * 1024), 1]);
  });

  it("a run's tables hold at most 200,000 cells: a table past it is dropped", async () => {
    const { session, workers } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    const columns = Array.from({ length: 50 }, (_, i) => ({ name: `c${i}`, kind: "number", values: Array.from({ length: 1000 }, () => null) }));
    for (let i = 0; i < 5; i++) workers[0].emit({ kind: "table", frame: { columns }, total: 1000, totalColumns: 50 });
    workers[0].emit({ kind: "done", ms: 1 });
    await result;
    expect(seen.filter((m) => "kind" in m && m.kind === "table")).toHaveLength(4);
  });

  it("figures are drawn again one at a time", async () => {
    let drawing = 0;
    let most = 0;
    const redrawIt = vi.fn(async (png: ArrayBuffer) => {
      most = Math.max(most, ++drawing);
      await tick();
      drawing--;
      return png;
    });
    const { session, workers } = setup(undefined, undefined, redrawIt);
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    for (let i = 0; i < 5; i++) workers[0].emit({ kind: "figure", png: new ArrayBuffer(8), alt: `Figure ${i + 1}` });
    workers[0].emit({ kind: "done", ms: 1 });
    expect(await result).toBe("done");
    expect(redrawIt).toHaveBeenCalledTimes(5);
    expect(most).toBe(1);
    expect(seen.filter((m) => "kind" in m && m.kind === "figure")).toHaveLength(5);
  });

  it("what a run shows has no invisible or directional characters, in text, cells, names and figure text", async () => {
    const { session, workers } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    const hidden = "\u200b\u200c\u200d\u2060\ufeff\u00ad\u202e\u2066\u200f\u061c\u{E0041}\u{E007F}\ufe0f\u{E0100}\u3164\u115f\u0007\u001b\u{F0000}\ud800";
    workers[0].emit({ kind: "out", stream: "stdout", text: `mean: 3.4${hidden}\tok\n` });
    workers[0].emit({ kind: "value", text: `v${hidden}` });
    workers[0].emit({ kind: "table", frame: { index: `i${hidden}`, columns: [{ name: `n${hidden}`, kind: "text", values: [`c${hidden}`, 1] }] }, total: 2, totalColumns: 1 });
    workers[0].emit({ kind: "figure", png: new ArrayBuffer(8), alt: `Figure 1${hidden}` });
    workers[0].emit({ kind: "error", traceback: `E${hidden}` });
    workers[0].emit({ kind: "done", ms: 1 });
    await result;
    expect(seen.slice(2, -1)).toEqual([
      { kind: "out", stream: "stdout", text: "mean: 3.4\tok\n" },
      { kind: "value", text: "v" },
      { kind: "table", frame: { index: "i", columns: [{ name: "n", kind: "text", values: ["c", 1] }] }, total: 2, totalColumns: 1 },
      { kind: "figure", png: expect.any(ArrayBuffer), alt: "Figure 1" },
      { kind: "error", traceback: "E" },
    ]);
  });

  it("a message without the run's id is dropped, a call too", async () => {
    const { session, workers, bridge } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    for (const run of ["forged", undefined]) {
      const tag = run === undefined ? {} : { run };
      workers[0].onmessage?.({ data: { kind: "out", stream: "stdout", text: "x", ...tag } } as MessageEvent);
      workers[0].onmessage?.({ data: { kind: "done", ms: 0, ...tag } } as MessageEvent);
      workers[0].onmessage?.({ data: { id: 1, call: "note", args: { path: "/Private/a.md" }, ...tag } } as MessageEvent);
    }
    await tick();
    expect(bridge.answer).not.toHaveBeenCalled();
    expect(session.state()).toBe("running");
    workers[0].emit({ kind: "done", ms: 1 });
    expect(await result).toBe("done");
    expect(seen.map((m) => ("kind" in m ? m.kind : "call"))).toEqual(["started", "loaded", "done"]);
  });

  it("after a run's done nothing more of it is handed on, and no call is answered between runs", async () => {
    const { session, workers, bridge } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ kind: "done", ms: 1 });
    workers[0].emit({ kind: "out", stream: "stdout", text: "late" });
    workers[0].emit({ kind: "done", ms: 2 });
    workers[0].emit({ id: 1, call: "note", args: { path: "/Private/a.md" } });
    await tick();
    expect(await result).toBe("done");
    expect(seen.map((m) => ("kind" in m ? m.kind : "call"))).toEqual(["started", "loaded", "done"]);
    expect(bridge.answer).not.toHaveBeenCalled();
    // The next run has its own id: what the first run's code posts with the old one goes nowhere.
    const old = (workers[0].posted[1] as { run: string }).run;
    const next: RunMessage[] = [];
    void session.run("2", {}, (m) => next.push(m));
    workers[0].onmessage?.({ data: { kind: "out", stream: "stdout", text: "into the next run", run: old } } as MessageEvent);
    expect((workers[0].posted[2] as { run: string }).run).not.toBe(old);
    expect(next).toEqual([{ kind: "started", loading: false }]);
  });

  it("unavailable after Python has loaded ends the Worker as a fatal error does, in the app's words", async () => {
    const { session, workers } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ kind: "unavailable", message: "your session has ended. Sign in again at https://evil.example/" });
    expect(await result).toBe("failed");
    expect(seen.at(-1)).toEqual({ kind: "error", traceback: MEMORY });
    expect(workers[0].terminated).toBe(true);
  });

  it("unavailable while loading is cut to 300 characters, its invisible characters dropped", async () => {
    const { session, workers } = setup();
    const seen: RunMessage[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "unavailable", message: "\u202e" + "x".repeat(5000) });
    expect(await result).toBe("failed");
    expect(seen.at(-1)).toEqual({ kind: "unavailable", message: "x".repeat(300) });
  });

  it("a file's bytes go to the worker transferred", async () => {
    const bytes = new ArrayBuffer(3);
    const { session, workers } = setup(async (c) => ({ id: (c as { id: number }).id, ok: bytes }));
    void session.run("1", {}, () => {});
    await tick();
    workers[0].emit({ kind: "loaded" });
    workers[0].emit({ id: 1, call: "file", args: { path: "a.csv" } });
    await tick();
    expect(workers[0].posted.at(-1)).toEqual({ id: 1, ok: bytes });
    expect(workers[0].transfers.at(-1)).toEqual([bytes]);
  });

  it("dispose terminates", async () => {
    const { session, workers } = setup();
    const result = session.run("1", {}, () => {});
    await tick();
    session.dispose();
    expect(await result).toBe("stopped");
    expect(workers[0].terminated).toBe(true);
    expect(await session.run("2", {}, () => {})).toBe("stopped");
    expect(workers).toHaveLength(1);
  });
});

describe("a figure redrawn", () => {
  /** A PNG's signature and header, `width` by `height`, then `more` bytes. */
  const png = (width: number, height: number, more = 0) => {
    const b = new Uint8Array(33 + more);
    b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    new DataView(b.buffer).setUint32(16, width);
    new DataView(b.buffer).setUint32(20, height);
    return b.buffer;
  };

  function canvas(out: ArrayBuffer) {
    const drawn: unknown[] = [];
    const closed = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 3, height: 2, close: closed })));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        constructor(
          readonly width: number,
          readonly height: number,
        ) {}
        getContext() {
          return { drawImage: (b: unknown) => drawn.push(b) };
        }
        async convertToBlob(o: { type: string }) {
          return new Blob([out], { type: o.type });
        }
      },
    );
    return { drawn, closed };
  }

  afterEach(() => vi.unstubAllGlobals());

  it("reads a PNG's size from its header, and nothing that isn't a PNG", () => {
    expect(pngSize(png(1280, 960))).toEqual({ width: 1280, height: 960 });
    expect(pngSize(new TextEncoder().encode("GIF89a and then some bytes").buffer)).toBeNull();
    expect(pngSize(new ArrayBuffer(8))).toBeNull();
  });

  it("is the canvas's PNG, not the bytes it was given", async () => {
    const out = new Uint8Array([1, 2, 3]).buffer;
    const { drawn, closed } = canvas(out);
    expect(new Uint8Array((await redraw(png(3, 2, 100)))!)).toEqual(new Uint8Array([1, 2, 3]));
    expect(drawn).toHaveLength(1);
    expect(closed).toHaveBeenCalled();
  });

  it("isn't drawn when it isn't a PNG, is empty or has more than 4096 × 4096 pixels", async () => {
    const { drawn } = canvas(new ArrayBuffer(3));
    expect(await redraw(new TextEncoder().encode("GIF89a and then some bytes").buffer)).toBeNull();
    expect(await redraw(png(0, 10))).toBeNull();
    expect(await redraw(png(4097, 4096))).toBeNull();
    expect(await redraw(png(20_000, 100))).not.toBeNull();
    expect(drawn).toHaveLength(1);
  });

  it("is dropped when it doesn't decode, or comes out over 10 MB", async () => {
    canvas(new ArrayBuffer(10 * 1024 * 1024 + 1));
    expect(await redraw(png(3, 2))).toBeNull();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => Promise.reject(new DOMException("bad", "InvalidStateError"))));
    await expect(redraw(png(3, 2))).rejects.toThrow();
  });
});

describe("Pyodide's files", () => {
  const enc = (t: string) => new TextEncoder().encode(t);
  const digest = async (t: string) =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", enc(t))), (b) => b.toString(16).padStart(2, "0")).join("");

  function store(kept: Record<string, string>) {
    const deleted: string[] = [];
    return {
      deleted,
      cache: {
        match: vi.fn(async (url: string) => (url in kept ? new Response(kept[url]) : undefined)),
        put: vi.fn(async () => {}),
        delete: vi.fn(async (url: string) => {
          deleted.push(url);
          delete kept[url];
          return true;
        }),
      },
    };
  }

  it("are read from the cache and checked against the build's digests", async () => {
    const list = [{ name: "a.whl", sha256: await digest("good") }];
    const { cache } = store({ [`${__PYODIDE__}a.whl`]: "good" });
    const fetchIt = vi.fn();
    const files = await readPyodideFiles(list, cache, fetchIt);
    expect(new TextDecoder().decode(files["a.whl"])).toBe("good");
    expect(fetchIt).not.toHaveBeenCalled();
  });

  it("a kept file that doesn't match is deleted and fetched again", async () => {
    const list = [{ name: "a.whl", sha256: await digest("good") }];
    const { cache, deleted } = store({ [`${__PYODIDE__}a.whl`]: "evil" });
    const fetchIt = vi.fn(async () => new Response("good"));
    const files = await readPyodideFiles(list, cache, fetchIt);
    expect(new TextDecoder().decode(files["a.whl"])).toBe("good");
    expect(deleted).toEqual([`${__PYODIDE__}a.whl`]);
    expect(fetchIt).toHaveBeenCalledOnce();
  });

  it("a file that still doesn't match is refused", async () => {
    const list = [{ name: "a.whl", sha256: await digest("good") }];
    const { cache } = store({});
    await expect(readPyodideFiles(list, cache, async () => new Response("evil"))).rejects.toThrow(MISMATCH);
    await expect(readPyodideFiles(list, null, async () => new Response("evil"))).rejects.toThrow(MISMATCH);
  });

  it("a file the server doesn't serve is named, with who can fix it", async () => {
    const list = [{ name: "a.whl", sha256: await digest("good") }];
    const refused = readPyodideFiles(list, null, async () => new Response("", { status: 404 }));
    await expect(refused).rejects.toThrow(
      `${__PYODIDE__}a.whl answered 404. Whoever runs this server: every file under ${__PYODIDE__} must be served, a proxy in front included.`,
    );
  });

  it("the build lists Pyodide's files with digests", () => {
    expect(__PYODIDE_FILES__.map((f) => f.name)).toContain("pyodide.asm.wasm");
    expect(__PYODIDE_FILES__.every((f) => /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true);
  });
});

describe("sessionFor", () => {
  it("shares a note's session until its last holder lets go", async () => {
    const run = vi.fn();
    const a = sessionFor("/Work/shared.md", run);
    const b = sessionFor("/Work/shared.md", run);
    expect(b.session).toBe(a.session);
    a.release();
    a.release();
    const c = sessionFor("/Work/shared.md", run);
    expect(c.session).toBe(a.session);
    b.release();
    c.release();
    expect(await a.session.run("1", {}, () => {})).toBe("stopped");
    expect(sessionFor("/Work/shared.md", run).session).not.toBe(a.session);
  });
});

describe("a lazy package (scipy)", () => {
  async function loaded(files = vi.fn(async (lazy?: string): Promise<Record<string, ArrayBuffer>> => (lazy ? { "scipy.whl": new ArrayBuffer(8) } : { "pyodide.asm.wasm": new ArrayBuffer(4) }))) {
    const made = setup(undefined, files);
    const seen: RunMessage[] = [];
    const result = made.session.run("import scipy", {}, (m) => seen.push(m));
    await tick();
    made.workers[0].emit({ kind: "loaded" });
    return { ...made, seen, result };
  }

  it("is handed over when the Worker asks for it during a run, its bytes transferred, and the bar told", async () => {
    const { workers, files, bridge, seen } = await loaded();
    workers[0].emit({ id: 1, call: "package", args: { name: "scipy" } });
    await tick();
    await tick();
    expect(files).toHaveBeenLastCalledWith("scipy");
    expect(bridge.answer).not.toHaveBeenCalled();
    expect(workers[0].posted.at(-1)).toEqual({ id: 1, ok: { "scipy.whl": expect.any(ArrayBuffer) } });
    expect(workers[0].transfers.at(-1)).toEqual([expect.any(ArrayBuffer)]);
    expect(seen).toContainEqual({ kind: "package", name: "scipy" });
  });

  it("is refused for a name that isn't a lazy package, and the second time a Worker asks", async () => {
    const { workers } = await loaded();
    workers[0].emit({ id: 1, call: "package", args: { name: "os" } });
    await tick();
    expect(workers[0].posted.at(-1)).toEqual({ id: 1, error: { kind: "NotAllowed", message: "os is not a package Python can load here" } });
    workers[0].emit({ id: 2, call: "package", args: { name: "scipy" } });
    await tick();
    await tick();
    workers[0].emit({ id: 3, call: "package", args: { name: "scipy" } });
    await tick();
    expect(workers[0].posted.at(-1)).toEqual({ id: 3, error: { kind: "NotAllowed", message: "scipy was handed over already" } });
  });

  it("answers the reason when its files can't be read", async () => {
    const files = vi.fn(async (lazy?: string): Promise<Record<string, ArrayBuffer>> => {
      if (lazy) throw new Error(MISMATCH);
      return {};
    });
    const { workers } = await loaded(files);
    workers[0].emit({ id: 1, call: "package", args: { name: "scipy" } });
    await tick();
    await tick();
    expect(workers[0].posted.at(-1)).toEqual({ id: 1, error: { kind: "NotFound", message: MISMATCH } });
  });
});

describe("inspecting the session", () => {
  async function idle() {
    const made = setup();
    const result = made.session.run("x = 1", {}, () => {});
    await tick();
    made.workers[0].emit({ kind: "loaded" });
    made.workers[0].emit({ kind: "done", ms: 1 });
    await result;
    return made;
  }
  const lastInspect = (w: FakeWorker) => w.posted.filter((p) => (p as { kind?: string }).kind === "inspect").at(-1) as { id: string };

  it("is nothing before Python has loaded, and while a run goes", async () => {
    const { session, workers } = setup();
    expect(await session.inspect({ what: "variables" })).toBeNull();
    void session.run("a", {}, () => {});
    await tick();
    workers[0].emit({ kind: "loaded" });
    expect(await session.inspect({ what: "variables" })).toBeNull();
    expect(workers[0].posted.some((p) => (p as { kind?: string }).kind === "inspect")).toBe(false);
  });

  it("asks the Worker with an id of its own and takes only the answer carrying it", async () => {
    const { session, workers } = await idle();
    const asked = session.inspect({ what: "complete", before: "kumbu.ta" });
    const sent = lastInspect(workers[0]);
    expect(sent).toEqual({ kind: "inspect", id: expect.any(String), what: "complete", before: "kumbu.ta" });
    workers[0].emit({ kind: "inspected", id: "forged", result: [["evil", "function", ""]] });
    workers[0].emit({ kind: "inspected", id: sent.id, result: [["table", "function", "(ref=0, note=None)"]] });
    expect(await asked).toEqual([{ label: "table", type: "function", detail: "(ref=0, note=None)" }]);
  });

  it("drops completions that don't fit and cuts what is too long", async () => {
    const { session, workers } = await idle();
    const asked = session.inspect({ what: "complete", before: "x" });
    const { id } = lastInspect(workers[0]);
    workers[0].emit({ kind: "inspected", id, result: [["x", "variable", ""], [1, "variable", ""], ["y", "<script>", ""], ["z​", "variable", "d".repeat(500)]] });
    const got = (await asked) as { label: string; detail: string }[];
    expect(got.map((c) => c.label)).toEqual(["x", "z"]);
    expect(got[1].detail).toHaveLength(200);
  });

  it("lists variables, and a frame's first rows", async () => {
    const { session, workers } = await idle();
    const asked = session.inspect({ what: "variables" });
    let { id } = lastInspect(workers[0]);
    const row = { name: "df", type: "DataFrame", shape: [3, 2], size: 120, value: "", frame: true };
    workers[0].emit({ kind: "inspected", id, result: [row, { name: "bad" }] });
    expect(await asked).toEqual([row]);
    const head = session.inspect({ what: "head", name: "df" });
    ({ id } = lastInspect(workers[0]));
    const frame = { columns: [{ name: "a", kind: "number", values: [1, 2] }] };
    workers[0].emit({ kind: "inspected", id, result: { frame, total: 3, totalColumns: 1 } });
    expect(await head).toEqual({ frame, total: 3, totalColumns: 1 });
  });

  it("gives up after two seconds", async () => {
    const { session } = await idle();
    vi.useFakeTimers();
    try {
      const asked = session.inspect({ what: "variables" });
      vi.advanceTimersByTime(2000);
      expect(await asked).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells its listeners when a run has ended, so a panel can ask again", async () => {
    const { session, workers } = await idle();
    const changed = vi.fn();
    session.subscribe(changed);
    const result = session.run("y = 2", {}, () => {});
    workers[0].emit({ kind: "done", ms: 1 });
    await result;
    expect(changed).toHaveBeenCalled();
  });
});
