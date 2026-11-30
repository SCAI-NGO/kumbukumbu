// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";
import type { Answer, FromWorker } from "./protocol";
import { MEMORY, pythonSession } from "./session";

class FakeWorker {
  posted: unknown[] = [];
  terminated = false;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  postMessage(m: unknown) {
    this.posted.push(m);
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

function setup(answer: (call: unknown) => Promise<Answer> = async (c) => ({ id: (c as { id: number }).id, ok: "yes" })) {
  const workers: FakeWorker[] = [];
  const bridge = { answer: vi.fn(answer), cancel: vi.fn() };
  const files = vi.fn(async () => ({ "pyodide.asm.wasm": new ArrayBuffer(4) }));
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
    const seen: FromWorker[] = [];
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
    expect(seen).toEqual([{ kind: "loaded" }, { kind: "out", stream: "stdout", text: "hi\n" }, { kind: "value", text: "2" }, { kind: "done", ms: 12 }]);
    expect(session.state()).toBe("idle");
    // Loaded once: the next run goes straight in.
    void session.run("2", {}, () => {});
    expect(workers).toHaveLength(1);
    expect(workers[0].posted[2]).toEqual({ kind: "run", code: "2", notePath: "/Work/n.md", frontmatter: {} });
  });

  it("a second run waits for the first", async () => {
    const { session, workers } = setup();
    const first = session.run("a", {}, () => {});
    const secondSeen: FromWorker[] = [];
    const second = session.run("b", {}, (m) => secondSeen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    expect(workers[0].posted.filter((m) => (m as { kind: string }).kind === "run")).toHaveLength(1);
    workers[0].emit({ kind: "error", traceback: "ZeroDivisionError" });
    workers[0].emit({ kind: "done", ms: 1 });
    expect(await first).toBe("failed");
    expect(workers[0].posted[2]).toMatchObject({ kind: "run", code: "b" });
    workers[0].emit({ kind: "done", ms: 1 });
    expect(await second).toBe("done");
    expect(secondSeen).toEqual([{ kind: "done", ms: 1 }]);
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
    const seen: FromWorker[] = [];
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
    const seen: FromWorker[] = [];
    void session.run("await kumbu.table(0)", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    const call = { id: 1, call: "table", args: { ref: 0 } };
    workers[0].emit(call);
    expect(bridge.answer).toHaveBeenCalledWith(call);
    expect(seen).toEqual([{ kind: "loaded" }]);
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
    const seen: FromWorker[] = [];
    const result = session.run("1", {}, (m) => seen.push(m));
    await tick();
    workers[0].emit({ kind: "loaded" });
    for (const m of [
      null,
      "done",
      { kind: "html", text: "<b>" },
      { kind: "out", stream: "stdout", text: 3 },
      { kind: "table", frame: { columns: [{ name: "a", kind: "number", values: [{}] }] }, total: 1 },
      { kind: "figure", png: "data:", alt: "x" },
      { id: -1, call: 5 },
    ]) {
      workers[0].emit(m);
    }
    workers[0].emit({ kind: "table", frame: { columns: [{ name: "a", kind: "number", values: [1, null] }] }, total: 2 });
    workers[0].emit({ kind: "done", ms: 1 });
    expect(await result).toBe("done");
    expect(seen.map((m) => (m as { kind: string }).kind)).toEqual(["loaded", "table", "done"]);
    expect(bridge.answer).not.toHaveBeenCalled();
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
