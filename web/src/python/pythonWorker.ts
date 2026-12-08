// SPDX-License-Identifier: AGPL-3.0-or-later
// The Python worker (preview spec §5, §7): Pyodide with numpy, pandas and matplotlib, scipy when a block imports it
// (ADR 0108), and the read-only module `kumbu`.
// Served under the Python policy (Security.PythonWorkerPolicy): it may compile WebAssembly and connect nowhere, so the
// page hands it Pyodide's files as bytes, and its reads go to the page as calls of the protocol (protocol.ts).
import type { PyodideInterface } from "pyodide";
import type { PyProxy } from "pyodide/ffi";
import kumbuSource from "./kumbu.py?raw";
import { type Answer, type Call, CUT, type FromWorker, type Inspect, type ToWorker } from "./protocol";

const indexURL = __PYODIDE__;
const TEXT = 1024 * 1024;
// The packages loaded when a block imports them, as the build lists their wheels (scripts/pyodide.mjs).
const lazy = new Set(__PYODIDE_FILES__.flatMap((f) => (f.package ? [f.package] : [])));

/**
 * Removes `name` from `target` and every prototype it inherits it from. The Worker is of the app's origin, so the
 * origin's storage and channels are in its reach unless taken away; the policy only stops connections.
 */
function remove(target: object, name: string) {
  for (let o: object | null = target; o !== null; o = Object.getPrototypeOf(o)) {
    if (Object.hasOwn(o, name)) delete (o as Record<string, unknown>)[name];
  }
  if (name in target) Object.defineProperty(target, name, { value: undefined, configurable: false, writable: false });
}

// The real fetch, for the check in `load` only: a module's own binding, which no code from a note can reach.
const realFetch = self.fetch.bind(self);

// Before any code from a note can run: the cache Pyodide's files are kept in (spec §6.2), the offline store's
// IndexedDB, the app's BroadcastChannels (`kumbu-mirror:*`, `kumbu-mode`, `kumbu-discreet`), the offline leader's
// Web Locks, the origin's file systems (the legacy one too), storage buckets and quota, and further workers. And every
// way to connect (audit 0.8.0 L8-07): the policy refuses them, and with them gone a weaker policy (a proxy that sets
// its own) still leaves Python none. `fetch` is put back in `load` as the one that serves the handed files.
const fileSystems = ["requestFileSystem", "requestFileSystemSync", "resolveLocalFileSystemURL", "resolveLocalFileSystemSyncURL"];
const connecting = ["fetch", "XMLHttpRequest", "WebSocket", "WebSocketStream", "EventSource", "WebTransport", "importScripts", "Notification", "FontFace"];
for (const name of ["caches", "indexedDB", "BroadcastChannel", "SharedWorker", "Worker", "cookieStore", ...connecting, ...fileSystems, ...fileSystems.map((n) => `webkit${n[0].toUpperCase()}${n.slice(1)}`)]) {
  remove(self, name);
}
for (const name of ["locks", "storage", "storageBuckets", "serviceWorker"]) remove(self.navigator, name);

/** The run being worked on: every message of a run carries its id, so the page can tell the Worker's own from the code's. */
let runId: string | null = null;

const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage("kind" in m && (m.kind === "loaded" || m.kind === "unavailable") ? m : { ...m, run: runId }, { transfer });

// Output in order: text is gathered and sent before anything else goes out, and while a long run writes, every 100 ms.
let pending: { stream: "stdout" | "stderr"; text: string } | null = null;
let sentAt = 0;
let written = 0;

let timer: ReturnType<typeof setTimeout> | undefined;

function flush() {
  clearTimeout(timer);
  timer = undefined;
  if (pending?.text) {
    post({ kind: "out", ...pending });
    sentAt = performance.now();
  }
  pending = null;
}

function writer(stream: "stdout" | "stderr") {
  const decoder = new TextDecoder();
  return {
    write(buffer: Uint8Array): number {
      // Before the first run (loading, as matplotlib building its font cache) there is no output to show.
      if (runBlock === null || written >= TEXT) return buffer.length;
      const part = buffer.subarray(0, TEXT - written);
      written += part.length;
      const text = decoder.decode(part, { stream: part.length === buffer.length });
      if (pending?.stream !== stream) flush();
      pending = { stream, text: (pending?.text ?? "") + text };
      if (written >= TEXT) {
        flush();
        post({ kind: "out", stream: "stderr", text: CUT });
      } else if (performance.now() - sentAt > 100 || pending.text.length > 64 * 1024) flush();
      // Also when the block waits (on a call, say), with nothing written after.
      else timer ??= setTimeout(flush, 100);
      return buffer.length;
    },
  };
}

const send = (m: FromWorker, transfer?: Transferable[]) => {
  flush();
  post(m, transfer);
};

// The calls of `kumbu` to the page, each waiting for its answer.
const waiting = new Map<number, (a: Answer) => void>();
let ids = 0;

/** JSON with the non-finite numbers of a column as text, which `kumbu` turns back into numbers. */
const json = (v: unknown) => JSON.stringify(v, (_, x: unknown) => (typeof x === "number" && !Number.isFinite(x) ? String(x) : x));

/** A call of the protocol to the page, settled with its answer. */
function ask(name: Call["call"], args: unknown): Promise<Answer> {
  const id = ++ids;
  const answered = new Promise<Answer>((resolve) => waiting.set(id, resolve));
  send({ id, call: name, args });
  return answered;
}

let pyodide: PyodideInterface | null = null;
// The lazy packages asked for already, loaded or not: each is asked for once.
const asked = new Set<string>();

/**
 * Loads the lazy packages `code` imports (scipy), their files asked of the page, which checks them as it checked
 * Pyodide's. One that can't be loaded says why on stderr; its import then fails as any missing module's does.
 */
async function packages(code: string): Promise<void> {
  if (!pyodide) return;
  let imports: string[];
  try {
    const found = (pyodide.pyimport("pyodide.code") as PyProxy & { find_imports(code: string): PyProxy }).find_imports(code);
    imports = found.toJs() as string[];
    found.destroy();
  } catch {
    // Code that doesn't parse: the run says so.
    return;
  }
  for (const name of new Set(imports)) {
    if (!lazy.has(name) || asked.has(name)) continue;
    asked.add(name);
    const answer = await ask("package", { name });
    if ("error" in answer) {
      send({ kind: "out", stream: "stderr", text: `${name} couldn't be loaded: ${answer.error.message}\n` });
      continue;
    }
    handed = answer.ok as Record<string, ArrayBuffer>;
    try {
      await pyodide.loadPackage(name, { messageCallback: () => {} });
    } finally {
      handed = {};
    }
  }
}

const host = {
  /** A call of the protocol; answers `["json", text]`, `["bytes", ArrayBuffer]` or `["error", kind, message]`. */
  call(name: Call["call"], args: string): Promise<unknown[]> {
    return ask(name, JSON.parse(args)).then((a) => {
      if ("error" in a) return ["error", a.error.kind, a.error.message];
      return a.ok instanceof ArrayBuffer ? ["bytes", a.ok] : ["json", json(a.ok)];
    });
  },
  table(frame: string, total: number, totalColumns: number) {
    const parsed = JSON.parse(frame) as { columns: { kind: string; values: unknown[] }[] };
    for (const c of parsed.columns) if (c.kind === "number") c.values = c.values.map((v) => (typeof v === "string" ? Number(v) : v));
    send({ kind: "table", frame: parsed as Extract<FromWorker, { kind: "table" }>["frame"], total, totalColumns });
  },
  chart(frame: string, total: number, chart: string) {
    const parsed = JSON.parse(frame) as { columns: { kind: string; values: unknown[] }[] };
    for (const c of parsed.columns) if (c.kind === "number") c.values = c.values.map((v) => (typeof v === "string" ? Number(v) : v));
    send({ kind: "chart", frame: parsed as Extract<FromWorker, { kind: "chart" }>["frame"], total, chart: JSON.parse(chart) as unknown });
  },
  value(text: string) {
    send({ kind: "value", text });
  },
  error(traceback: string) {
    send({ kind: "error", traceback });
  },
  figure(png: Uint8Array, alt: string) {
    const bytes = png.slice().buffer;
    send({ kind: "figure", png: bytes, alt }, [bytes]);
  },
  /** `kumbu.use`'s module, before it runs: the lazy packages it imports. */
  packages,
};

let runBlock: PyProxy | null = null;
let inspectSession: ((what: string, args: string) => string) | null = null;
let isPythonError: (e: unknown) => boolean = () => false;

/**
 * Whether the policy this Worker got refuses a connection to the app's own origin, as `Security.PythonWorkerPolicy`
 * does. A proxy that replaces the policy, or a browser that holds the Worker to another, may not.
 */
async function fenced(): Promise<boolean> {
  try {
    await realFetch(`${self.location.href}?fence`, { cache: "no-store", credentials: "omit" });
    return false;
  } catch {
    return true;
  }
}

// The only fetch Pyodide gets: the files the page handed over, by name; anything else is not there.
let handed: Record<string, ArrayBuffer> = {};

async function load(files: Record<string, ArrayBuffer>) {
  // The error is the way in: it names what is wrong and who can fix it.
  if (!(await fenced())) {
    post({ kind: "unavailable", message: "this server lets Python connect: whoever runs it must serve the Python worker with its own Content-Security-Policy, a proxy in front included." });
    return;
  }
  handed = files;
  try {
    Object.defineProperty(self, "fetch", { configurable: false, writable: false, value: async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const name = url.split(/[?#]/)[0].split("/").pop() ?? "";
      if (!Object.hasOwn(handed, name)) return new Response(null, { status: 404 });
      const type = name.endsWith(".wasm") ? "application/wasm" : name.endsWith(".json") ? "application/json" : "application/octet-stream";
      return new Response(handed[name], { headers: { "Content-Type": type } });
    } });
    const { loadPyodide } = (await import(/* @vite-ignore */ `${indexURL}pyodide.mjs`)) as { loadPyodide: (o: object) => Promise<PyodideInterface> };
    pyodide = await loadPyodide({ indexURL });
    const { PythonError } = pyodide.ffi;
    isPythonError = (e) => e instanceof PythonError;
    pyodide.setStdout(writer("stdout"));
    pyodide.setStderr(writer("stderr"));
    await pyodide.loadPackage(["numpy", "pandas", "matplotlib"], { messageCallback: () => {} });
    pyodide.registerJsModule("_kumbu_host", host);
    pyodide.FS.mkdirTree("/kumbu");
    pyodide.FS.writeFile("/kumbu/kumbu.py", kumbuSource);
    runBlock = (await pyodide.runPythonAsync(`
import sys
sys.path.insert(0, "/kumbu")
import kumbu
kumbu._start()
kumbu._run
`)) as PyProxy;
    inspectSession = pyodide.globals.get("kumbu")._inspect as (what: string, args: string) => string;
  } catch (e) {
    post({ kind: "unavailable", message: e instanceof Error ? e.message : String(e) });
    return;
  } finally {
    // Loaded, the bytes are no longer needed.
    handed = {};
  }
  post({ kind: "loaded" });
}

async function run(id: string, code: string, notePath: string, frontmatter: unknown) {
  runId = id;
  const started = performance.now();
  written = 0;
  sentAt = started;
  try {
    await packages(code);
    await (runBlock as unknown as (c: string, p: string, f: string) => Promise<void>)(code, notePath, JSON.stringify(frontmatter ?? {}));
  } catch (e) {
    // A Python exception that got past the block's own handling is output; anything else (Pyodide's fatal error, out
    // of memory) leaves the Worker unusable, and the page ends it.
    if (!isPythonError(e)) {
      flush();
      post({ kind: "fatal" });
      return;
    }
    send({ kind: "error", traceback: (e as Error).message });
  }
  send({ kind: "done", ms: Math.round(performance.now() - started) });
}

/** Answers the page's question about the session (ADR 0109), null where Python can't. */
function inspect(id: string, q: Inspect) {
  let result: unknown = null;
  try {
    if (inspectSession) result = JSON.parse(inspectSession(q.what, JSON.stringify(q)));
  } catch {
    // Null: the page shows nothing rather than a wrong answer.
  }
  post({ kind: "inspected", id, result });
}

// One run at a time, in the order they came, though the page sends the next only after `done`.
let runs = Promise.resolve();

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const m = event.data;
  if (!("kind" in m)) {
    const resolve = waiting.get(m.id);
    waiting.delete(m.id);
    resolve?.(m);
  } else if (m.kind === "load") void load(m.files);
  else if (m.kind === "inspect") inspect(m.id, m);
  else if (m.kind === "run") runs = runs.then(() => run(m.run, m.code, m.notePath, m.frontmatter));
};
