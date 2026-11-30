// SPDX-License-Identifier: AGPL-3.0-or-later
// The Python worker (preview spec §5, §7): Pyodide with numpy, pandas and matplotlib, and the read-only module `kumbu`.
// Served under the Python policy (Security.PythonWorkerPolicy): it may compile WebAssembly and connect nowhere, so the
// page hands it Pyodide's files as bytes, and its reads go to the page as calls of the protocol (protocol.ts).
import type { PyodideInterface } from "pyodide";
import type { PyProxy } from "pyodide/ffi";
import kumbuSource from "./kumbu.py?raw";
import type { Answer, Call, FromWorker, ToWorker } from "./protocol";

const indexURL = __PYODIDE__;
const TEXT = 1024 * 1024;
const CUT = "Output cut after 1 MB";

const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, { transfer });

// Output in order: text is gathered and sent before anything else goes out, and while a long run writes, every 100 ms.
let pending: { stream: "stdout" | "stderr"; text: string } | null = null;
let sentAt = 0;
let written = 0;

function flush() {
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
        post({ kind: "out", stream: "stderr", text: `\n${CUT}\n` });
      } else if (performance.now() - sentAt > 100 || pending.text.length > 64 * 1024) flush();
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

const host = {
  /** A call of the protocol; answers `["json", text]`, `["bytes", ArrayBuffer]` or `["error", kind, message]`. */
  call(name: Call["call"], args: string): Promise<unknown[]> {
    const id = ++ids;
    const answered = new Promise<Answer>((resolve) => waiting.set(id, resolve));
    send({ id, call: name, args: JSON.parse(args) });
    return answered.then((a) => {
      if ("error" in a) return ["error", a.error.kind, a.error.message];
      return a.ok instanceof ArrayBuffer ? ["bytes", a.ok] : ["json", json(a.ok)];
    });
  },
  table(frame: string, total: number) {
    const parsed = JSON.parse(frame) as { columns: { kind: string; values: unknown[] }[] };
    for (const c of parsed.columns) if (c.kind === "number") c.values = c.values.map((v) => (typeof v === "string" ? Number(v) : v));
    send({ kind: "table", frame: parsed as Extract<FromWorker, { kind: "table" }>["frame"], total });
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
};

let runBlock: PyProxy | null = null;

async function load(files: Record<string, ArrayBuffer>) {
  // The only fetch Pyodide gets: the files the page handed over, by name; anything else is not there.
  let handed: Record<string, ArrayBuffer> = files;
  self.fetch = async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const name = url.split(/[?#]/)[0].split("/").pop() ?? "";
    if (!Object.hasOwn(handed, name)) return new Response(null, { status: 404 });
    const type = name.endsWith(".wasm") ? "application/wasm" : name.endsWith(".json") ? "application/json" : "application/octet-stream";
    return new Response(handed[name], { headers: { "Content-Type": type } });
  };
  try {
    const { loadPyodide } = (await import(/* @vite-ignore */ `${indexURL}pyodide.mjs`)) as { loadPyodide: (o: object) => Promise<PyodideInterface> };
    const pyodide = await loadPyodide({ indexURL });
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
  } catch (e) {
    post({ kind: "unavailable", message: e instanceof Error ? e.message : String(e) });
    return;
  } finally {
    // Loaded, the bytes are no longer needed.
    handed = {};
  }
  post({ kind: "loaded" });
}

async function run(code: string, notePath: string, frontmatter: unknown) {
  const started = performance.now();
  written = 0;
  sentAt = started;
  try {
    await (runBlock as unknown as (c: string, p: string, f: string) => Promise<void>)(code, notePath, JSON.stringify(frontmatter ?? {}));
  } catch (e) {
    send({ kind: "error", traceback: e instanceof Error ? e.message : String(e) });
  }
  send({ kind: "done", ms: Math.round(performance.now() - started) });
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
  else if (m.kind === "run") runs = runs.then(() => run(m.code, m.notePath, m.frontmatter));
};
