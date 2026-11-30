// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";
import { type Answer, CUT } from "./protocol";
import { MEMORY, MISMATCH, pythonSession, readPyodideFiles, type RunMessage, sessionFor } from "./session";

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
  emit(m: unknown) {
    this.onmessage?.({ data: m } as MessageEvent);
  }
  fail() {
    this.onerror?.(new Event("error"));
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(
  answer: (call: unknown) => Promise<Answer> = async (c) => ({ id: (c as { id: number }).id, ok: "yes" }),
  files = vi.fn(async (): Promise<Record<string, ArrayBuffer>> => ({ "pyodide.asm.wasm": new ArrayBuffer(4) })),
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
  });
  return { session, workers, bridge, files };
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
    expect(workers[0].posted[1]).toEqual({ kind: "run", code: "1 + 1", notePath: "/Work/n.md", frontmatter: { title: "Sales" } });
    workers[0].emit({ kind: "out", stream: "stdout", text: "hi\n" });
    workers[0].emit({ kind: "value", text: "2" });
    workers[0].emit({ kind: "done", ms: 12 });
    expect(await result).toBe("done");
    expect(seen).toEqual([{ kind: "started", loading: true }, { kind: "loaded" }, { kind: "out", stream: "stdout", text: "hi\n" }, { kind: "value", text: "2" }, { kind: "done", ms: 12 }]);
    expect(session.state()).toBe("idle");
    // Loaded once: the next run goes straight in.
    void session.run("2", {}, () => {});
    expect(workers).toHaveLength(1);
    expect(workers[0].posted[2]).toEqual({ kind: "run", code: "2", notePath: "/Work/n.md", frontmatter: {} });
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
    expect(bridge.answer).toHaveBeenCalledWith(call);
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
