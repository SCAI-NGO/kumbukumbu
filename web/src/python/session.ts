// SPDX-License-Identifier: AGPL-3.0-or-later
// A note's Python on the page (preview spec §5.1): one Worker per note per tab, started on the first run, its runs
// queued. Stop ends the Worker, the only reliable way to end a loop; the next run starts a new one.
import { readNote } from "../api/notes";
import type { Runner } from "../queries/contract";
import { createBridge, responseOfFile } from "./bridge";
import { type Call, CUT, type FromWorker } from "./protocol";

export const MEMORY = "Python stopped: it ran out of memory.";
export const MISMATCH = "Python's files don't match this build.";

// What a run may send (spec §5.2), held here too: the Worker runs code from a note and may post anything.
const TEXT = 1024 * 1024;
const FIGURES = 20;
const FIGURE_BYTES = 10 * 1024 * 1024;
const TABLES = 50;

type Result = "done" | "stopped" | "failed";

/**
 * What a run hears: the Worker's messages, and the page's own `started` when its turn comes, Python loading first or
 * not (a run waits while another of the note's runs, or loads). The Worker can't send `started`: `fits` drops it.
 */
export type RunMessage = FromWorker | { kind: "started"; loading: boolean };

type Job = {
  code: string;
  frontmatter: unknown;
  on(m: RunMessage): void;
  end(r: Result): void;
  failed: boolean;
  text: number;
  cut: boolean;
  figures: number;
  tables: number;
};

export interface PythonSession {
  run(code: string, frontmatter: unknown, on: (m: RunMessage) => void): Promise<Result>;
  stop(): void;
  restart(): void;
  state(): "idle" | "loading" | "running";
  /** Whether the note has a Worker now, loading or loaded; `subscribe` hears when that changes. */
  alive(): boolean;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isText = (v: unknown) => typeof v === "string";
const kinds = new Set(["number", "date", "text", "bool"]);
const isCell = (v: unknown) => v === null || typeof v === "number" || typeof v === "string" || typeof v === "boolean";

/**
 * Whether a table's columns are of the protocol's shape and as long as each other, within the bounds, and its totals
 * at least as many rows and columns as it holds.
 */
function fitsTable(frame: unknown, total: unknown, totalColumns: unknown): boolean {
  if (!Number.isSafeInteger(total) || (total as number) < 0) return false;
  if (!isObject(frame) || !Array.isArray(frame.columns) || frame.columns.length > 50) return false;
  if (!Number.isSafeInteger(totalColumns) || (totalColumns as number) < frame.columns.length) return false;
  if (frame.index !== undefined && !isText(frame.index)) return false;
  const rows = isObject(frame.columns[0]) && Array.isArray(frame.columns[0].values) ? frame.columns[0].values.length : 0;
  return (
    rows <= 1000 &&
    (total as number) >= rows &&
    frame.columns.every(
      (c: unknown) => isObject(c) && isText(c.name) && kinds.has(c.kind as string) && Array.isArray(c.values) && c.values.length === rows && c.values.every(isCell),
    )
  );
}

/**
 * Whether a message from the Worker has the protocol's shape. The Worker runs code from a note, which may post
 * anything: what doesn't fit is dropped, so the block only ever gets text, column data and PNG bytes.
 */
function fits(m: Record<string, unknown>): boolean {
  switch (m.kind) {
    case "loaded":
    case "fatal":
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
    case "table":
      return fitsTable(m.frame, m.total, m.totalColumns);
    default:
      return false;
  }
}

/** The message within the run's bounds: as it is, cut, or dropped; the cut notice goes out once, after the last text that fits. */
function bounded(job: Job, m: Exclude<FromWorker, Call>): Exclude<FromWorker, Call>[] {
  switch (m.kind) {
    case "out":
    case "value":
    case "error": {
      const text = m.kind === "error" ? m.traceback : m.text;
      if (m.kind === "out" && m.stream === "stderr" && text === CUT) {
        if (job.cut) return [];
        job.cut = true;
        return [m];
      }
      if (job.cut) return [];
      const left = TEXT - job.text;
      if (text.length <= left) {
        job.text += text.length;
        return [m];
      }
      job.text = TEXT;
      job.cut = true;
      const part = text.slice(0, left);
      const notice: FromWorker = { kind: "out", stream: "stderr", text: CUT };
      if (part === "") return [notice];
      return [m.kind === "error" ? { kind: "error", traceback: part } : { ...m, text: part }, notice];
    }
    case "figure":
      if (job.figures >= FIGURES || m.png.byteLength > FIGURE_BYTES) return [];
      job.figures++;
      return [m];
    case "table":
      if (job.tables >= TABLES) return [];
      job.tables++;
      return [m];
    default:
      return [m];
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
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const l of [...listeners]) l();
  };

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
    const had = worker !== null;
    worker?.terminate();
    worker = null;
    loaded = false;
    deps.bridge.cancel();
    if (had) changed();
  }

  /** The Worker is gone or unusable: the run fails with `m`, and the next run starts a new Worker. */
  function fail(m: FromWorker) {
    end();
    current?.on(m);
    finish("failed");
  }

  /** The Worker died: before Python loaded, it couldn't start here; after, it ran out of memory (or crashed as if). */
  const died = () => fail(loaded ? { kind: "error", traceback: MEMORY } : { kind: "unavailable", message: "Python's worker stopped while loading." });

  function receive(w: Worker, data: unknown) {
    if (w !== worker || !isObject(data)) return;
    if ("call" in data) {
      // Answered to the Worker that asked, even after a Stop: a newer Worker counts its ids from the start.
      if (typeof data.call === "string") {
        void deps.bridge.answer(data).then((a) => w.postMessage(a, "ok" in a && a.ok instanceof ArrayBuffer ? [a.ok] : []));
      }
      return;
    }
    if (!fits(data) || !current) return;
    const m = data as Exclude<FromWorker, Call>;
    const job = current;
    switch (m.kind) {
      case "loaded":
        if (loaded) return;
        loaded = true;
        job.on(m);
        send(job);
        return;
      case "unavailable":
        return fail(m);
      case "fatal":
        return died();
      case "done":
        job.on(m);
        return finish(job.failed ? "failed" : "done");
    }
    if (m.kind === "error") job.failed = true;
    for (const b of bounded(job, m)) job.on(b);
  }

  function start() {
    const w = deps.worker();
    worker = w;
    changed();
    w.onmessage = (e: MessageEvent) => receive(w, e.data);
    w.onerror = (e: Event) => {
      e.preventDefault();
      if (w === worker) died();
    };
    deps.files().then(
      (files) => {
        if (w === worker) w.postMessage({ kind: "load", files }, Object.values(files));
      },
      (e: unknown) => {
        if (w === worker) fail({ kind: "unavailable", message: e instanceof Error ? e.message : String(e) });
      },
    );
  }

  function next() {
    if (current || queue.length === 0) return;
    current = queue.shift()!;
    current.on({ kind: "started", loading: !loaded });
    if (!worker) start();
    else if (loaded) send(current);
  }

  function stop() {
    end();
    const ended = [...(current ? [current] : []), ...queue.splice(0)];
    current = null;
    for (const job of ended) job.end("stopped");
  }

  return {
    run(code, frontmatter, on) {
      if (disposed) return Promise.resolve("stopped");
      return new Promise<Result>((end) => {
        queue.push({ code, frontmatter, on, end, failed: false, text: 0, cut: false, figures: 0, tables: 0 });
        next();
      });
    },
    stop,
    restart: stop,
    state: () => (current === null ? "idle" : loaded ? "running" : "loading"),
    alive: () => worker !== null,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      disposed = true;
      stop();
    },
  };
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (bytes: ArrayBuffer) => hex(await crypto.subtle.digest("SHA-256", bytes));

type Store = Pick<Cache, "match" | "put" | "delete">;

/**
 * Pyodide's files as bytes for the Worker, which can't fetch (spec §7), each checked against the build's digest: any
 * page of the origin can write the cache they are kept in. Read from the cache of this version where they are kept
 * (the app shell's worker keeps them there on first use), else fetched and kept, which a full quota may refuse. A kept
 * file that doesn't match is deleted and fetched again, once; one that still doesn't is refused.
 */
export async function readPyodideFiles(
  list: { name: string; sha256: string }[],
  cache: Store | null,
  fetchIt: (url: string) => Promise<Response>,
): Promise<Record<string, ArrayBuffer>> {
  const fetched = async (url: string) => {
    const response = await fetchIt(url);
    if (!response.ok) throw new Error(`Python's files could not be loaded: ${response.status}`);
    return response;
  };
  const read = async ({ name, sha256: expected }: { name: string; sha256: string }) => {
    const url = __PYODIDE__ + name;
    const kept = await cache?.match(url);
    if (kept?.ok) {
      const bytes = await kept.arrayBuffer();
      if ((await sha256(bytes)) === expected) return bytes;
      await cache!.delete(url);
    }
    const fresh = await fetched(url);
    const bytes = await fresh.clone().arrayBuffer();
    if ((await sha256(bytes)) !== expected) throw new Error(MISMATCH);
    await cache?.put(url, fresh).catch(() => {});
    return bytes;
  };
  const files: Record<string, ArrayBuffer> = {};
  await Promise.all(list.map(async (f) => (files[f.name] = await read(f))));
  return files;
}

const cacheName = `kumbu-pyodide-${__PYODIDE__.split("/").at(-2)!.slice("pyodide-".length)}`;

/** This build's Pyodide files, through the browser's cache; the refetch after a mismatch skips the HTTP cache. */
async function pyodideFiles(): Promise<Record<string, ArrayBuffer>> {
  const cache = typeof caches === "undefined" ? null : await caches.open(cacheName).catch(() => null);
  return readPyodideFiles(__PYODIDE_FILES__, cache, (url) => fetch(url, { cache: "no-store" }));
}

const shared = new Map<string, { session: PythonSession; holders: number; run: Runner }>();

/**
 * The note's session in this tab, shared by the views that show the note: each holder releases it when it unmounts,
 * and the last release ends it. The bridge runs queries with the newest holder's Runner.
 */
export function sessionFor(notePath: string, run: Runner): { session: PythonSession; release(): void } {
  let entry = shared.get(notePath);
  if (entry) {
    entry.holders++;
    entry.run = run;
  } else {
    const made: { session: PythonSession; holders: number; run: Runner } = { session: null as unknown as PythonSession, holders: 1, run };
    made.session = pythonSession(notePath, {
      worker: () => new Worker(new URL("./pythonWorker.ts", import.meta.url), { type: "module", name: "python" }),
      files: pyodideFiles,
      bridge: createBridge({ readNote, fetchFile: responseOfFile, run: (request) => made.run(request), notePath }),
    });
    shared.set(notePath, made);
    entry = made;
  }
  const held = entry;
  let released = false;
  return {
    session: held.session,
    release() {
      if (released) return;
      released = true;
      if (--held.holders > 0) return;
      held.session.dispose();
      if (shared.get(notePath) === held) shared.delete(notePath);
    },
  };
}
