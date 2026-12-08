// SPDX-License-Identifier: AGPL-3.0-or-later
// A note's Python on the page (preview spec §5.1): one Worker per note per tab, started on the first run, its runs
// queued. Stop ends the Worker, the only reliable way to end a loop; the next run starts a new one.
import { readNote } from "../api/notes";
import type { Runner } from "../queries/contract";
import { createBridge, responseOfFile } from "./bridge";
import type { Frame } from "./columns";
import { visible } from "./keepOutput";
import { type Call, CUT, type FromWorker, type Inspect } from "./protocol";
import type { Source } from "./provenance";

export const MEMORY = "Python stopped: it ran out of memory.";
export const MISMATCH = "Python's files don't match this build.";

// What a run may send (spec §5.2), held here too: the Worker runs code from a note and may post anything.
const TEXT = 1024 * 1024;
const FIGURES = 20;
const FIGURE_BYTES = 10 * 1024 * 1024;
const TABLES = 50;
// A table's text (its names and its text and date cells), all of a run's tables together: a cell has no bound of its own.
const TABLE_TEXT = 2 * 1024 * 1024;
// A run's cells, all its tables together: a number, a boolean or an empty cell holds no text, and each is drawn.
const CELLS = 200_000;
// What a Worker that couldn't start may say before Python has loaded: a line in the bar.
const UNAVAILABLE = 300;
// A figure's alt text, which the page shows under it and Keep output writes (kumbu.py's ALT).
const ALT = 300;
// The largest figure the page draws, in pixels: a 4096 × 4096 canvas, which every browser can make.
const PIXELS = 4096 * 4096;

/** What a run's output says in place of a figure the page couldn't draw. */
export const LEFT_OUT = "A figure was left out: it isn't a PNG of at most 16 million pixels that the page can draw.\n";

type Result = "done" | "stopped" | "failed";

/**
 * What a run hears: the Worker's messages, and the page's own `started` when its turn comes, Python loading first or
 * not (a run waits while another of the note's runs, or loads), and `sources`, what its calls read, right before `done`
 * (kept output and runs spec §2). The Worker can send neither: `fits` drops them.
 */
export type RunMessage = FromWorker | { kind: "started"; loading: boolean } | { kind: "package"; name: string } | { kind: "sources"; sources: Source[] };

/** The packages loaded only when a block imports them, as the build lists their wheels (scripts/pyodide.mjs). */
export const LAZY = new Set(__PYODIDE_FILES__.flatMap((f) => (f.package ? [f.package] : [])));

/** A completion from the session: its name, its kind (CodeMirror's `type`) and a signature or type. */
export type Completion = { label: string; type: string; detail: string };
/** A variable of the session: `shape` for what has one (rows and columns), `size` in bytes, `frame` for a DataFrame or Series. */
export type Variable = { name: string; type: string; shape: number[] | null; size: number | null; value: string; frame: boolean };
/** A frame's first rows, as a run's table comes. */
export type Head = { frame: Frame; total: number; totalColumns: number };

const KINDS = new Set(["variable", "function", "method", "class", "namespace", "property", "keyword", "constant"]);
// What an answer may hold: the Worker runs code from a note and may post anything.
const ITEMS = 500;
const NAME = 200;
const DETAIL = 200;
const INSPECT_MS = 2000;

type Job = {
  /** The run's id, in every message of the run the Worker sends; what doesn't carry it is not the run's. */
  id: string;
  /** Sent to the Worker; until then no call is answered for it. */
  sent: boolean;
  /** The Worker said `done`: nothing more of the run is handed on. */
  over: boolean;
  code: string;
  frontmatter: unknown;
  on(m: RunMessage): void;
  end(r: Result): void;
  failed: boolean;
  text: number;
  cut: boolean;
  figures: number;
  tables: number;
  tableText: number;
  cells: number;
  /** Settles once the run's figures so far are drawn and handed on; what comes after them waits for it. */
  pending: Promise<void> | null;
  /** What the run's calls read, by the bridge's word, each once, first read first. */
  sources: Map<string, Source>;
};

export interface PythonSession {
  run(code: string, frontmatter: unknown, on: (m: RunMessage) => void): Promise<Result>;
  /** Asks the note's Python while it is loaded and idle; null otherwise, after two seconds, or for an answer that doesn't fit. */
  inspect(q: { what: "complete"; before: string }): Promise<Completion[] | null>;
  inspect(q: { what: "variables" }): Promise<Variable[] | null>;
  inspect(q: { what: "head"; name: string }): Promise<Head | null>;
  stop(): void;
  restart(): void;
  state(): "idle" | "loading" | "running";
  /** Whether the note has a Worker now, loading or loaded; `subscribe` hears when that changes, and when a run ends. */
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

/** How much text a table holds: its names, and its cells that are text (dates come as text too). */
function tableText(frame: Frame): number {
  let n = frame.index?.length ?? 0;
  for (const c of frame.columns) {
    n += c.name.length;
    for (const v of c.values) if (typeof v === "string") n += v.length;
  }
  return n;
}

const cut = (text: string, n: number) => [...visible(text)].slice(0, n).join("");

/** The answer to `q` as the page uses it, null where it doesn't fit; what can't be seen is dropped, long text cut. */
function inspected(q: Inspect, result: unknown): Completion[] | Variable[] | Head | null {
  switch (q.what) {
    case "complete": {
      if (!Array.isArray(result)) return null;
      return result.slice(0, ITEMS).flatMap((c: unknown) => {
        if (!Array.isArray(c) || !isText(c[0]) || !isText(c[1]) || !isText(c[2]) || !KINDS.has(c[1]) || c[0].length > NAME) return [];
        const label = visible(c[0]);
        return label ? [{ label, type: c[1], detail: cut(c[2], DETAIL) }] : [];
      });
    }
    case "variables": {
      if (!Array.isArray(result)) return null;
      const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
      return result.slice(0, ITEMS).flatMap((v: unknown) => {
        if (!isObject(v) || !isText(v.name) || v.name.length > NAME || !isText(v.type) || !isText(v.value) || typeof v.frame !== "boolean") return [];
        if (v.shape !== null && !(Array.isArray(v.shape) && v.shape.length <= 8 && v.shape.every(count))) return [];
        if (v.size !== null && !count(v.size)) return [];
        return [{ name: visible(v.name), type: cut(v.type, NAME), shape: v.shape as number[] | null, size: v.size as number | null, value: cut(v.value, DETAIL), frame: v.frame }];
      });
    }
    case "head": {
      if (!isObject(result) || !fitsTable(result.frame, result.total, result.totalColumns)) return null;
      const m = seen({ kind: "table", frame: result.frame as Frame, total: result.total as number, totalColumns: result.totalColumns as number });
      return m.kind === "table" ? { frame: m.frame, total: m.total, totalColumns: m.totalColumns } : null;
    }
  }
}

/** The message without what the reader can't see (`visible`), in each of its texts. */
function seen(m: Exclude<FromWorker, Call>): Exclude<FromWorker, Call> {
  switch (m.kind) {
    case "out":
    case "value":
      return m.text === CUT ? m : { ...m, text: visible(m.text) };
    case "error":
      return { ...m, traceback: visible(m.traceback) };
    case "figure":
      return { ...m, alt: visible(m.alt) };
    case "table": {
      const { index, columns } = m.frame;
      const cell = (v: string | number | boolean | null) => (typeof v === "string" ? visible(v) : v);
      const frame = { ...(index === undefined ? {} : { index: visible(index) }), columns: columns.map((c) => ({ ...c, name: visible(c.name), values: c.values.map(cell) })) };
      return { ...m, frame: frame as Frame };
    }
    default:
      return m;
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
      return [{ ...m, alt: [...m.alt].slice(0, ALT).join("") }];
    case "table": {
      const text = tableText(m.frame);
      const cells = m.frame.columns.length * (m.frame.columns[0]?.values.length ?? 0);
      if (job.tables >= TABLES || text > TABLE_TEXT - job.tableText || cells > CELLS - job.cells) return [];
      job.tables++;
      job.tableText += text;
      job.cells += cells;
      return [m];
    }
    default:
      return [m];
  }
}

export function pythonSession(
  notePath: string,
  deps: {
    worker(): Worker;
    /** Pyodide's files the Worker loads with, or a lazy package's (`lazy`). */
    files(lazy?: string): Promise<Record<string, ArrayBuffer>>;
    bridge: ReturnType<typeof createBridge>;
    /** A figure's PNG drawn again by the page, null where it can't be (`redraw`). */
    redraw(png: ArrayBuffer): Promise<ArrayBuffer | null>;
  },
): PythonSession {
  let worker: Worker | null = null;
  let loaded = false;
  let current: Job | null = null;
  let disposed = false;
  // The lazy packages the Worker got: each is handed over once.
  let handed = new Set<string>();
  // The questions asked of the Worker, by the page's id.
  const asked = new Map<string, (result: unknown) => void>();
  const queue: Job[] = [];
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const l of [...listeners]) l();
  };

  function send(job: Job) {
    job.sent = true;
    worker!.postMessage({ kind: "run", run: job.id, code: job.code, notePath, frontmatter: job.frontmatter });
  }

  function finish(result: Result) {
    const job = current;
    current = null;
    job?.end(result);
    next();
    changed();
  }

  /** Ends the Worker and the calls it made; its late messages and answers no longer reach the session. */
  function end() {
    const had = worker !== null;
    worker?.terminate();
    worker = null;
    loaded = false;
    handed = new Set();
    for (const answer of asked.values()) answer(undefined);
    asked.clear();
    deps.bridge.cancel();
    if (had) changed();
  }

  /** The Worker is gone or unusable: the run fails with `m`, and the next run starts a new Worker. */
  function fail(m: FromWorker) {
    end();
    current?.on(m);
    finish("failed");
  }

  /** Hands `then` on once the run's figures before it are drawn and handed on; not if the run has ended by then. */
  function after(job: Job, then: () => void) {
    if (!job.pending) return then();
    job.pending = job.pending.then(() => {
      if (current === job) then();
    });
  }

  /**
   * Hands a message of the run on, in the order it came. A figure is drawn again first (spec §7.2): what is shown and
   * kept is pixels the page drew, never bytes the Worker hid in the file; one the page can't draw is left out, and says so.
   */
  function deliver(job: Job, m: Exclude<FromWorker, Call>) {
    if (m.kind !== "figure") return after(job, () => job.on(m));
    // One at a time: twenty canvases of 4,096 × 4,096 at once end a tab on a phone.
    job.pending = (job.pending ?? Promise.resolve()).then(async () => {
      if (current !== job) return;
      const png = await deps.redraw(m.png).catch(() => null);
      if (current !== job) return;
      job.on(png ? { ...m, png } : { kind: "out", stream: "stderr", text: LEFT_OUT });
    });
  }

  /** The Worker died: before Python loaded, it couldn't start here; after, it ran out of memory (or crashed as if). */
  const died = () => fail(loaded ? { kind: "error", traceback: MEMORY } : { kind: "unavailable", message: "Python's worker stopped while loading." });

  /**
   * A message of the Worker. The note's code runs there and may post anything (audit 0.8.0 L8-04): `loaded` and
   * `unavailable` count only while Python loads, and once loaded `unavailable` ends the Worker as a crash does; every
   * other message, calls included, counts only with the id of the run sent last, which a block's code never sees, and
   * only until that run's `done`.
   */
  function receive(w: Worker, data: unknown) {
    if (w !== worker || !isObject(data)) return;
    if (data.kind === "inspected" && isText(data.id)) {
      const answer = asked.get(data.id);
      asked.delete(data.id);
      answer?.(data.result);
      return;
    }
    if (!current) return;
    const job = current;
    const { run, ...rest } = data;
    if (!("call" in rest)) {
      if (rest.kind === "loaded" || rest.kind === "unavailable") {
        if (!fits(rest)) return;
        if (!loaded && rest.kind === "loaded") {
          loaded = true;
          job.on({ kind: "loaded" });
          send(job);
        } else if (!loaded) fail({ kind: "unavailable", message: [...visible(rest.message as string)].slice(0, UNAVAILABLE).join("") });
        else if (rest.kind === "unavailable") died();
        return;
      }
    }
    if (!job.sent || job.over || run !== job.id) return;
    if ("call" in rest) {
      if (rest.call === "package") return void hand(w, job, rest.id, rest.args);
      // Answered to the Worker that asked, even after a Stop: a newer Worker counts its ids from the start.
      if (typeof rest.call === "string") {
        const read = (s: Source) => {
          const key = JSON.stringify(s.kind === "this" ? [s.kind, s.ref] : [s.kind, s.path]);
          if (!job.sources.has(key)) job.sources.set(key, s);
        };
        void deps.bridge.answer({ id: rest.id, call: rest.call, args: rest.args }, read).then((a) => w.postMessage(a, "ok" in a && a.ok instanceof ArrayBuffer ? [a.ok] : []));
      }
      return;
    }
    if (!fits(rest)) return;
    const m = seen(rest as Exclude<FromWorker, Call>);
    switch (m.kind) {
      case "fatal":
        return died();
      case "done":
        job.over = true;
        return after(job, () => {
          if (job.sources.size > 0) job.on({ kind: "sources", sources: [...job.sources.values()] });
          job.on(m);
          finish(job.failed ? "failed" : "done");
        });
    }
    if (m.kind === "error") job.failed = true;
    for (const b of bounded(job, m)) deliver(job, b);
  }

  /** A lazy package's files for an import of the run (ADR 0108): each once per Worker, checked as Pyodide's own are. */
  async function hand(w: Worker, job: Job, id: unknown, args: unknown) {
    const name = isObject(args) && isText(args.name) ? args.name : "";
    const refuse = (kind: "NotAllowed" | "NotFound", message: string) => w.postMessage({ id, error: { kind, message } });
    if (!LAZY.has(name)) return refuse("NotAllowed", `${cut(name, 40)} is not a package Python can load here`);
    if (handed.has(name)) return refuse("NotAllowed", `${name} was handed over already`);
    handed.add(name);
    job.on({ kind: "package", name });
    try {
      const files = await deps.files(name);
      if (w === worker) w.postMessage({ id, ok: files }, Object.values(files));
    } catch (e) {
      if (w === worker) refuse("NotFound", e instanceof Error ? e.message : String(e));
    }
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
        queue.push({ id: crypto.randomUUID(), sent: false, over: false, code, frontmatter, on, end, failed: false, text: 0, cut: false, figures: 0, tables: 0, tableText: 0, cells: 0, pending: null, sources: new Map() });
        next();
      });
    },
    inspect: ((q: Inspect) => {
      const w = worker;
      if (!w || !loaded || current) return Promise.resolve(null);
      const id = crypto.randomUUID();
      return new Promise<unknown>((resolve) => {
        const timer = setTimeout(() => {
          asked.delete(id);
          resolve(null);
        }, INSPECT_MS);
        asked.set(id, (result) => {
          clearTimeout(timer);
          resolve(result === undefined ? null : inspected(q, result));
        });
        w.postMessage({ kind: "inspect", id, ...q });
      });
    }) as PythonSession["inspect"],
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

/** A PNG's width and height from its header; null for bytes that aren't a PNG. */
export function pngSize(png: ArrayBuffer): { width: number; height: number } | null {
  if (png.byteLength < 24) return null;
  const b = new Uint8Array(png, 0, 16);
  const head = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]; // the signature, then IHDR's length and name
  if (!head.every((v, i) => b[i] === v)) return null;
  const view = new DataView(png);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * A figure as the page shows and keeps it: decoded, drawn into a canvas of its size and encoded as PNG again, so bytes
 * after the image's end and chunks that aren't pixels (text, metadata) are gone. Null for what isn't a PNG, is empty,
 * has more than PIXELS or comes out over 10 MB; rejects when it doesn't decode.
 */
export async function redraw(png: ArrayBuffer): Promise<ArrayBuffer | null> {
  const size = pngSize(png);
  if (!size || size.width === 0 || size.height === 0 || size.width * size.height > PIXELS) return null;
  const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    const out = await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer();
    return out.byteLength <= FIGURE_BYTES ? out : null;
  } finally {
    bitmap.close();
  }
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
    // The error is the way in: it names the file and who can make the server serve it.
    if (!response.ok)
      throw new Error(
        `${url} answered ${response.status}. Whoever runs this server: every file under ${__PYODIDE__} must be served, a proxy in front included.`,
      );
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

/**
 * This build's Pyodide files, through the browser's cache; the refetch after a mismatch skips the HTTP cache. Those
 * Python loads with, or a lazy package's wheels (`lazy`).
 */
async function pyodideFiles(lazy?: string): Promise<Record<string, ArrayBuffer>> {
  const cache = typeof caches === "undefined" ? null : await caches.open(cacheName).catch(() => null);
  return readPyodideFiles(
    __PYODIDE_FILES__.filter((f) => f.package === lazy),
    cache,
    (url) => fetch(url, { cache: "no-store" }),
  );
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
      redraw,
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
