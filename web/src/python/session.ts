// SPDX-License-Identifier: AGPL-3.0-or-later
// A note's Python on the page (preview spec §5.1): one Worker per note per tab, started on the first run, its runs
// queued. Stop ends the Worker, the only reliable way to end a loop; the next run starts a new one.
import { readNote } from "../api/notes";
import type { Runner } from "../queries/contract";
import { createBridge, responseOfFile } from "./bridge";
import type { Call, FromWorker } from "./protocol";

export const MEMORY = "Python stopped: it ran out of memory.";

type Result = "done" | "stopped" | "failed";
type Job = { code: string; frontmatter: unknown; on(m: FromWorker): void; end(r: Result): void; failed: boolean };

export interface PythonSession {
  run(code: string, frontmatter: unknown, on: (m: FromWorker) => void): Promise<Result>;
  stop(): void;
  restart(): void;
  state(): "idle" | "loading" | "running";
  dispose(): void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isText = (v: unknown) => typeof v === "string";
const kinds = new Set(["number", "date", "text", "bool"]);
const isCell = (v: unknown) => v === null || typeof v === "number" || typeof v === "string" || typeof v === "boolean";

/**
 * Whether a message from the Worker has the protocol's shape. The Worker runs code from a note, which may post
 * anything: what doesn't fit is dropped, so the block only ever gets text, column data and PNG bytes.
 */
function fits(m: Record<string, unknown>): boolean {
  switch (m.kind) {
    case "loaded":
      return true;
    case "unavailable":
      return isText(m.message);
    case "out":
      return (m.stream === "stdout" || m.stream === "stderr") && isText(m.text);
    case "value":
      return isText(m.text);
    case "error":
      return isText(m.traceback);
    case "done":
      return typeof m.ms === "number";
    case "figure":
      return m.png instanceof ArrayBuffer && isText(m.alt);
    case "table": {
      const f = m.frame;
      if (typeof m.total !== "number" || !isObject(f) || !Array.isArray(f.columns) || f.columns.length > 50) return false;
      if (f.index !== undefined && !isText(f.index)) return false;
      return f.columns.every(
        (c: unknown) => isObject(c) && isText(c.name) && kinds.has(c.kind as string) && Array.isArray(c.values) && c.values.length <= 1000 && c.values.every(isCell),
      );
    }
    default:
      return false;
  }
}

export function pythonSession(
  notePath: string,
  deps: { worker(): Worker; files(): Promise<Record<string, ArrayBuffer>>; bridge: ReturnType<typeof createBridge> },
): PythonSession {
  let worker: Worker | null = null;
  let loaded = false;
  let current: Job | null = null;
  let disposed = false;
  const queue: Job[] = [];

  function send(job: Job) {
    worker!.postMessage({ kind: "run", code: job.code, notePath, frontmatter: job.frontmatter });
  }

  function finish(result: Result) {
    const job = current;
    current = null;
    job?.end(result);
    next();
  }

  /** Ends the Worker and the calls it made; its late messages and answers no longer reach the session. */
  function end() {
    worker?.terminate();
    worker = null;
    loaded = false;
    deps.bridge.cancel();
  }

  function receive(w: Worker, data: unknown) {
    if (w !== worker || !isObject(data)) return;
    if ("call" in data) {
      // Answered to the Worker that asked, even after a Stop: a newer Worker counts its ids from the start.
      if (typeof data.call === "string") void deps.bridge.answer(data).then((a) => w.postMessage(a));
      return;
    }
    if (!fits(data) || !current) return;
    const m = data as Exclude<FromWorker, Call>;
    const job = current;
    if (m.kind === "loaded") {
      if (loaded) return;
      loaded = true;
      job.on(m);
      send(job);
      return;
    }
    job.on(m);
    if (m.kind === "error") job.failed = true;
    if (m.kind === "unavailable") {
      end();
      finish("failed");
    } else if (m.kind === "done") finish(job.failed ? "failed" : "done");
  }

  function start() {
    const w = deps.worker();
    worker = w;
    w.onmessage = (e: MessageEvent) => receive(w, e.data);
    w.onerror = (e: Event) => {
      e.preventDefault();
      if (w !== worker) return;
      end();
      current?.on({ kind: "error", traceback: MEMORY });
      finish("failed");
    };
    deps.files().then(
      (files) => {
        if (w === worker) w.postMessage({ kind: "load", files }, Object.values(files));
      },
      (e: unknown) => {
        if (w !== worker) return;
        end();
        current?.on({ kind: "error", traceback: `Python's files could not be loaded: ${e instanceof Error ? e.message : String(e)}` });
        finish("failed");
      },
    );
  }

  function next() {
    if (current || queue.length === 0) return;
    current = queue.shift()!;
    if (!worker) start();
    else if (loaded) send(current);
  }

  function stop() {
    end();
    const ended = [...(current ? [current] : []), ...queue.splice(0)];
    current = null;
    for (const job of ended) job.end("stopped");
  }

  const self: PythonSession = {
    run(code, frontmatter, on) {
      if (disposed) return Promise.resolve("stopped");
      return new Promise<Result>((end) => {
        queue.push({ code, frontmatter, on, end, failed: false });
        next();
      });
    },
    stop,
    restart: stop,
    state: () => (current === null ? "idle" : loaded ? "running" : "loading"),
    dispose() {
      disposed = true;
      stop();
      if (sessions.get(notePath) === self) sessions.delete(notePath);
    },
  };
  return self;
}

const PYODIDE = __PYODIDE__;
const cacheName = `kumbu-pyodide-${PYODIDE.split("/").at(-2)!.slice("pyodide-".length)}`;

/**
 * Pyodide's files as bytes for the Worker, which can't fetch (spec §7): `files.json`, then each file it names, from
 * the cache of this version where they are kept (the app shell's worker keeps them there on first use), else fetched
 * and kept, which a full quota may refuse.
 */
export async function pyodideFiles(): Promise<Record<string, ArrayBuffer>> {
  const cache = typeof caches === "undefined" ? null : await caches.open(cacheName).catch(() => null);
  const read = async (name: string) => {
    const url = PYODIDE + name;
    const kept = await cache?.match(url);
    if (kept?.ok) return kept;
    const fresh = await fetch(url);
    if (!fresh.ok) throw new Error(`${name}: ${fresh.status}`);
    await cache?.put(url, fresh.clone()).catch(() => {});
    return fresh;
  };
  const names: unknown = await (await read("files.json")).json();
  if (!Array.isArray(names) || !names.every((n) => typeof n === "string" && /^[\w.+-]+$/.test(n))) throw new Error("files.json is not a list of file names");
  const files: Record<string, ArrayBuffer> = {};
  await Promise.all(names.map(async (n: string) => (files[n] = await (await read(n)).arrayBuffer())));
  return files;
}

const sessions = new Map<string, PythonSession>();

/** The note's session in this tab, started on first use; the note view disposes it when it unmounts. */
export function sessionFor(notePath: string, run: Runner): PythonSession {
  const kept = sessions.get(notePath);
  if (kept) return kept;
  const made = pythonSession(notePath, {
    worker: () => new Worker(new URL("./pythonWorker.ts", import.meta.url), { type: "module", name: "python" }),
    files: pyodideFiles,
    bridge: createBridge({ readNote, fetchFile: responseOfFile, run, notePath }),
  });
  sessions.set(notePath, made);
  return made;
}
