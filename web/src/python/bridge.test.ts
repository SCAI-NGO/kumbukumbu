// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";
import type { RunOutcome, RunRequest } from "../queries/contract";
import { createBridge } from "./bridge";
import type { Source } from "./provenance";

const note = `---
title: Sales
---
| a | b |
| - | - |
| 1 | x |

| c |
| - |
| 2 |
^second
`;

class Http extends Error {
  constructor(readonly status: number) {
    super("http");
  }
}

function setup(over: Partial<Parameters<typeof createBridge>[0]> = {}) {
  const readNote = vi.fn(async (path: string) => {
    if (path === "/Work/missing.md") throw new Http(404);
    if (path === "/Work/secret.md") throw new Http(403);
    return { content: note };
  });
  const fetchFile = vi.fn(async (_v: string, _p: string, _s: AbortSignal) => new Response("a,b\n1,2\n"));
  const requests: RunRequest[] = [];
  const stop = vi.fn();
  let outcome: Promise<RunOutcome> = Promise.resolve({ run: { total: 1, columns: [], rows: [], groups: [], views: [], view: "v", limit: null } as never });
  const run = vi.fn((r: RunRequest) => {
    requests.push(r);
    return { result: outcome, stop };
  });
  const bridge = createBridge({ readNote, fetchFile, run, notePath: "/Work/Sub/n.md", ...over });
  return { bridge, readNote, fetchFile, run, requests, stop, setOutcome: (o: Promise<RunOutcome>) => (outcome = o) };
}

const err = (a: unknown) => (a as { error: { kind: string; message: string } }).error;

describe("the bridge", () => {
  it("an unknown call is refused", async () => {
    const { bridge } = setup();
    expect(err(await bridge.answer({ id: 1, call: "write", args: {} })).kind).toBe("TypeError");
    expect(err(await bridge.answer("nope")).kind).toBe("TypeError");
    expect(err(await bridge.answer({ id: 1, call: "note", args: { path: 3 } })).kind).toBe("TypeError");
    expect(err(await bridge.answer({ id: 1, call: "note", args: { path: "x".repeat(1025) } })).kind).toBe("TypeError");
  });

  it("a path climbing out of the vault is refused", async () => {
    const { bridge, readNote } = setup();
    for (const path of ["../../x.md", "/Work/../x.md", "/Work/../../x.md", "../../../x"]) {
      const a = await bridge.answer({ id: 1, call: "note", args: { path } });
      expect(err(a)).toEqual({ kind: "TypeError", message: "Path leaves the vault" });
    }
    expect(readNote).not.toHaveBeenCalled();
  });

  it("a relative path is the note's folder's", async () => {
    const { bridge, readNote } = setup();
    await bridge.answer({ id: 1, call: "note", args: { path: "./a/../x.md" } });
    await bridge.answer({ id: 2, call: "note", args: { path: "../y.md" } });
    await bridge.answer({ id: 3, call: "note", args: { path: "/Other//z.md" } });
    expect(readNote.mock.calls.map((c) => c[0])).toEqual(["/Work/Sub/x.md", "/Work/y.md", "/Other/z.md"]);
  });

  it("note answers path, front matter and text", async () => {
    const { bridge } = setup();
    const a = await bridge.answer({ id: 1, call: "note", args: { path: "/Work/n.md" } });
    expect(a).toMatchObject({ id: 1, ok: { path: "/Work/n.md", frontmatter: { title: "Sales" } } });
    expect((a as { ok: { text: string } }).ok.text).toContain("| a | b |");
    expect((a as { ok: { text: string } }).ok.text).not.toContain("title:");
  });

  it("table by index and by block id", async () => {
    const { bridge } = setup();
    const byIndex = (await bridge.answer({ id: 1, call: "table", args: { ref: 1 } })) as { ok: { columns: { name: string }[] } };
    expect(byIndex.ok.columns[0].name).toBe("c");
    const byId = (await bridge.answer({ id: 2, call: "table", args: { ref: "^second", note: "/Work/n.md" } })) as { ok: { columns: { name: string }[] } };
    expect(byId.ok.columns[0].name).toBe("c");
    const all = (await bridge.answer({ id: 3, call: "tables", args: {} })) as { ok: unknown[] };
    expect(all.ok).toHaveLength(2);
  });

  it("a missing block id or index is NotFound, a malformed ref a TypeError", async () => {
    const { bridge } = setup();
    expect(err(await bridge.answer({ id: 1, call: "table", args: { ref: "^nope" } })).kind).toBe("NotFound");
    expect(err(await bridge.answer({ id: 1, call: "table", args: { ref: 9 } })).kind).toBe("NotFound");
    expect(err(await bridge.answer({ id: 1, call: "table", args: { ref: "second" } })).kind).toBe("TypeError");
    expect(err(await bridge.answer({ id: 1, call: "table", args: { ref: 1.5 } })).kind).toBe("TypeError");
    expect(err(await bridge.answer({ id: 1, call: "table", args: { ref: -1 } })).kind).toBe("TypeError");
  });

  it("query sends rows 100000 and the args, and may not search by meaning (audit 0.8.0 D7)", async () => {
    const { bridge, requests } = setup();
    const a = await bridge.answer({ id: 1, call: "query", args: { path: "q.md", view: "v", args: { who: "me", tags: ["a", "b"] } } });
    expect(a).toMatchObject({ id: 1, ok: { columns: [{ name: "file.path" }] } });
    expect(requests).toEqual([{ path: "/Work/Sub/q.md", view: "v", args: { who: "me", tags: ["a", "b"] }, rows: 100000, meaning: false }]);
    expect(err(await bridge.answer({ id: 2, call: "query", args: { path: "q.md", args: { n: 1 } } })).kind).toBe("TypeError");
    expect(err(await bridge.answer({ id: 2, call: "query", args: { path: "q.md" } })).kind).toBe("TypeError");
  });

  it("more than 100000 rows is TooLarge", async () => {
    const { bridge, setOutcome } = setup();
    setOutcome(Promise.resolve({ run: { total: 100001, columns: [], rows: [], groups: [], views: [], view: "v", limit: null } as never }));
    expect(err(await bridge.answer({ id: 1, call: "query", args: { path: "/Work/q.md", args: {} } })).kind).toBe("TooLarge");
  });

  it("a failed query is QueryFailed with message and position", async () => {
    const { bridge, setOutcome } = setup();
    setOutcome(Promise.resolve({ failure: { code: "x", message: "Unknown column", position: 7, param: null } }));
    const e = err(await bridge.answer({ id: 1, call: "query", args: { path: "/Work/q.md", args: {} } }));
    expect(e.kind).toBe("QueryFailed");
    expect(e.message).toContain("Unknown column");
    expect(e.message).toContain("7");
  });

  it("file answers the bytes", async () => {
    const { bridge, fetchFile } = setup();
    const a = (await bridge.answer({ id: 1, call: "file", args: { path: "x.csv" } })) as { ok: ArrayBuffer };
    expect(new TextDecoder().decode(a.ok)).toBe("a,b\n1,2\n");
    expect(fetchFile.mock.calls[0].slice(0, 2)).toEqual(["Work", "Sub/x.csv"]);
  });

  it("a 51 MB file is TooLarge, its body never read", async () => {
    const response = new Response("x", { headers: { "Content-Length": String(51 * 1024 * 1024) } });
    const body = vi.spyOn(response, "arrayBuffer");
    const stream = vi.spyOn(response.body!, "getReader");
    const { bridge } = setup({ fetchFile: async () => response });
    expect(err(await bridge.answer({ id: 1, call: "file", args: { path: "/Work/big.bin" } })).kind).toBe("TooLarge");
    expect(body).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });

  it("a body past 50 MB without a length is TooLarge", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent++ < 60) c.enqueue(chunk);
        else c.close();
      },
    });
    const { bridge } = setup({ fetchFile: async () => new Response(body) });
    expect(err(await bridge.answer({ id: 1, call: "file", args: { path: "/Work/big.bin" } })).kind).toBe("TooLarge");
    expect(sent).toBeLessThan(60);
  });

  it("403 is NotAllowed, 404 NotFound", async () => {
    const { bridge } = setup({ fetchFile: async (_v, p) => new Response(null, { status: p === "a" ? 403 : p === "b" ? 401 : 404 }) });
    expect(err(await bridge.answer({ id: 1, call: "file", args: { path: "/Work/a" } })).kind).toBe("NotAllowed");
    expect(err(await bridge.answer({ id: 2, call: "file", args: { path: "/Work/b" } })).kind).toBe("NotAllowed");
    expect(err(await bridge.answer({ id: 3, call: "file", args: { path: "/Work/c" } })).kind).toBe("NotFound");
    expect(err(await bridge.answer({ id: 4, call: "note", args: { path: "/Work/missing.md" } })).kind).toBe("NotFound");
    expect(err(await bridge.answer({ id: 5, call: "note", args: { path: "/Work/secret.md" } })).kind).toBe("NotAllowed");
  });

  it("the ninth call in flight is refused", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { bridge } = setup({ readNote: async () => (await gate, { content: note }) });
    const pending = Array.from({ length: 8 }, (_, i) => bridge.answer({ id: i, call: "note", args: { path: "/Work/n.md" } }));
    const ninth = await bridge.answer({ id: 9, call: "note", args: { path: "/Work/n.md" } });
    expect(err(ninth)).toEqual({ kind: "TypeError", message: "Too many calls at once" });
    release();
    expect((await Promise.all(pending)).every((a) => "ok" in a)).toBe(true);
    expect("ok" in (await bridge.answer({ id: 10, call: "note", args: { path: "/Work/n.md" } }))).toBe(true);
  });

  it("cancel stops runs and aborts fetches", async () => {
    let signal!: AbortSignal;
    const never = new Promise<RunOutcome>(() => {});
    const { bridge, setOutcome, stop } = setup({
      fetchFile: (_v, _p, s) => {
        signal = s;
        return new Promise(() => {});
      },
    });
    setOutcome(never);
    const q = bridge.answer({ id: 1, call: "query", args: { path: "/Work/q.md", args: {} } });
    const f = bridge.answer({ id: 2, call: "file", args: { path: "/Work/x.csv" } });
    await Promise.resolve();
    bridge.cancel();
    expect(stop).toHaveBeenCalledOnce();
    expect(signal.aborted).toBe(true);
    expect(err(await q).kind).toBe("TypeError");
    expect(err(await f).kind).toBe("TypeError");
    // The bridge lives on: a later call works.
    expect("ok" in (await bridge.answer({ id: 3, call: "note", args: { path: "/Work/n.md" } }))).toBe(true);
  });

  it("odd ids, control characters and oversized query args are refused", async () => {
    const { bridge, requests } = setup();
    for (const id of [-1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1]) {
      expect(err(await bridge.answer({ id, call: "note", args: { path: "/Work/n.md" } })).kind).toBe("TypeError");
    }
    for (const path of ["/Work/a\u0085b", "/Work/a\u007fb", "/Work/a\nb"]) {
      expect(err(await bridge.answer({ id: 1, call: "note", args: { path } })).kind).toBe("TypeError");
    }
    const q = (a: unknown) => bridge.answer({ id: 1, call: "query", args: { path: "/Work/q.md", args: a } });
    expect(err(await q(Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, "v"])))).kind).toBe("TypeError");
    expect(err(await q({ a: "x".repeat(1025) })).kind).toBe("TypeError");
    expect(err(await q({ a: Array(1001).fill("x") })).kind).toBe("TypeError");
    expect(err(await q({ a: ["x".repeat(1025)] })).kind).toBe("TypeError");
    expect(requests).toHaveLength(0);
    await q(JSON.parse('{"__proto__": "p"}'));
    expect(Object.getPrototypeOf(requests[0].args)).toBeNull();
  });

  it("front matter that is not a mapping becomes {}", async () => {
    const { bridge } = setup({ readNote: async () => ({ content: "---\n- a\n- b\n---\ntext\n" }) });
    expect(await bridge.answer({ id: 1, call: "note", args: { path: "/Work/n.md" } })).toMatchObject({ ok: { frontmatter: {} } });
  });
});

describe("what the bridge read (kept output and runs spec §2)", () => {
  it("names each source a call read, with the version the server answered with", async () => {
    const readNote = vi.fn(async (path: string) => ({ content: note, version: `v-${path}` }));
    const fetchFile = vi.fn(async () => new Response("a,b\n", { headers: { ETag: '"f7"' } }));
    const { bridge } = setup({ readNote, fetchFile });
    const read: unknown[] = [];
    const onRead = (s: unknown) => read.push(s);
    await bridge.answer({ id: 1, call: "note", args: { path: "Other.md" } }, onRead);
    await bridge.answer({ id: 2, call: "table", args: { note: "/Work/T.md", ref: 0 } }, onRead);
    await bridge.answer({ id: 3, call: "file", args: { path: "runs.csv" } }, onRead);
    await bridge.answer({ id: 4, call: "query", args: { path: "/Work/Q.base", args: {} } }, onRead);
    expect(read).toEqual([
      { kind: "read", path: "/Work/Sub/Other.md", version: "v-/Work/Sub/Other.md" },
      { kind: "read", path: "/Work/T.md", version: "v-/Work/T.md" },
      { kind: "read", path: "/Work/Sub/runs.csv", version: "f7" },
      { kind: "query", path: "/Work/Q.base" },
    ]);
  });

  it("names the note's own tables by their hash, its own text without one", async () => {
    const { bridge } = setup();
    const read: Source[] = [];
    const onRead = (s: Source) => void read.push(s);
    await bridge.answer({ id: 1, call: "table", args: { ref: "^second" } }, onRead);
    await bridge.answer({ id: 2, call: "tables", args: {} }, onRead);
    await bridge.answer({ id: 3, call: "note", args: { path: "n.md" } }, onRead);
    expect(read.map((r) => [r.kind, "ref" in r ? r.ref : undefined])).toEqual([
      ["this", "^second"],
      ["this", "*"],
      ["this", null],
    ]);
    expect((read[0] as { hash: string }).hash).toMatch(/^[0-9a-f]{16}$/);
    expect((read[2] as { hash: null }).hash).toBeNull();
  });

  it("names nothing for a call that failed, and a file without its version where none came", async () => {
    const { bridge } = setup();
    const read: unknown[] = [];
    await bridge.answer({ id: 1, call: "note", args: { path: "/Work/missing.md" } }, (s) => read.push(s));
    await bridge.answer({ id: 2, call: "file", args: { path: "/Work/a.csv" } }, (s) => read.push(s));
    expect(read).toEqual([{ kind: "read", path: "/Work/a.csv", version: null }]);
  });
});
