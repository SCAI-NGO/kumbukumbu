// SPDX-License-Identifier: AGPL-3.0-or-later
import { parse as parseYaml } from "yaml";
import { api } from "../api/client";
import { fetchFile as fetchStoredFile } from "../api/notes";
import { offlineSource } from "../offline/source";
import { splitFrontmatter } from "../note/properties";
import type { Runner } from "../queries/contract";
import { frameOfRun, tablesOf } from "./columns";
import { frameHash, type Source } from "./provenance";
import type { Answer } from "./protocol";

/**
 * The page's side of the Python Worker's read calls (preview spec §4). The Worker is untrusted: it may run a note from
 * someone else, so every call is checked here as input from outside, and answered with the signed-in user's own
 * readers, so it reads what the user can read and nothing more. It knows five calls and forwards no URL, header or method.
 */

const MAX_PATH = 1024;
const MAX_ROWS = 100_000;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_IN_FLIGHT = 8;
const blockRef = /^\^[A-Za-z0-9-]+$/;
const MAX_ARGS = 64;
const MAX_ITEM = 1024;
const MAX_LIST = 1000;
const calls = new Set(["table", "tables", "note", "query", "file"]);

export interface BridgeDeps {
  readNote(path: string): Promise<{ content: string; version?: string }>;
  /** The raw answer for a file (`vault`, `path` within it): its status and length header are read before its body. */
  fetchFile(vault: string, path: string, signal: AbortSignal): Promise<Response>;
  run: Runner;
  notePath: string;
}

class Refusal extends Error {
  constructor(
    readonly kind: Extract<Answer, { error: unknown }>["error"]["kind"],
    message: string,
  ) {
    super(message);
  }
}

const bad = (message: string) => new Refusal("TypeError", message);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A note's front matter as Python's `dict`: `{}` where there is none, or it isn't a mapping. */
export function frontmatterOf(content: string): Record<string, unknown> {
  const { frontmatter } = splitFrontmatter(content);
  if (frontmatter === null) return {};
  try {
    const data: unknown = parseYaml(frontmatter);
    return isObject(data) ? data : {};
  } catch {
    return {};
  }
}

/** A path from Python as an absolute vault path: relative to the note's folder, `.`/`..`/empty segments resolved, never above the vault. */
function resolvePath(raw: unknown, notePath: string): string {
  if (typeof raw !== "string" || raw === "" || raw.length > MAX_PATH) throw bad("Path must be a text of 1 to 1,024 characters");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(raw)) throw bad("Path has control characters");
  const base = raw.startsWith("/") ? [] : notePath.split("/").filter(Boolean).slice(0, -1);
  const parts = [...base];
  for (const s of raw.split("/")) {
    if (s === "" || s === ".") continue;
    if (s === "..") {
      if (parts.length <= 1) throw bad("Path leaves the vault");
      parts.pop();
    } else parts.push(s);
  }
  if (parts.length < 2) throw bad("Path names no note or file in a vault");
  return `/${parts.join("/")}`;
}

/** Where a failed read came from, in the Worker's terms. */
function refusalOf(e: unknown, path: string): Refusal {
  if (e instanceof Refusal) return e;
  const status = isObject(e) ? e.status : undefined;
  if (status === 404) return new Refusal("NotFound", `No note or file ${path}`);
  if (status === 401 || status === 403) return new Refusal("NotAllowed", `Not allowed to read ${path}`);
  return bad(`Could not read ${path}`);
}

export function createBridge(deps: BridgeDeps): { answer(call: unknown, read?: (s: Source) => void): Promise<Answer>; cancel(): void } {
  // A cancel ends the calls in flight, not the bridge: each call holds the controller it started under.
  let controller = new AbortController();
  const stops = new Set<() => void>();
  let inFlight = 0;

  /** The promise, or a refusal as soon as the bridge is cancelled. */
  const unlessCancelled = <T>(ctl: AbortController, p: Promise<T>): Promise<T> =>
    ctl.signal.aborted
      ? Promise.reject(bad("Cancelled"))
      : new Promise<T>((resolve, reject) => {
          const onAbort = () => reject(bad("Cancelled"));
          ctl.signal.addEventListener("abort", onAbort, { once: true });
          p.then(resolve, reject).finally(() => ctl.signal.removeEventListener("abort", onAbort));
        });

  async function noteAt(ctl: AbortController, path: string) {
    const view = await unlessCancelled(ctl, deps.readNote(path)).catch((e) => {
      throw refusalOf(e, path);
    });
    return { path, content: view.content, version: view.version ?? null };
  }

  /**
   * The file's bytes, refused over 50 MB by its length header before the body is read, and by the count while reading
   * where there is none; with the version its `ETag` names, null where there is none (the offline copy).
   */
  async function readFile(ctl: AbortController, path: string): Promise<{ bytes: ArrayBuffer; version: string | null }> {
    const vault = path.split("/")[1];
    const response = await unlessCancelled(ctl, deps.fetchFile(vault, path.slice(vault.length + 2), ctl.signal)).catch((e) => {
      throw refusalOf(e, path);
    });
    if (response.status === 404) throw refusalOf({ status: 404 }, path);
    if (response.status === 401 || response.status === 403) throw refusalOf({ status: response.status }, path);
    if (!response.ok) throw refusalOf(null, path);
    const version = /^(?:W\/)?"([^"]+)"$/.exec(response.headers.get("ETag") ?? "")?.[1] ?? null;
    const tooLarge = new Refusal("TooLarge", `${path} is over 50 MB, the bound for Python`);
    const length = Number(response.headers.get("Content-Length"));
    if (response.headers.get("Content-Length") !== null && length > MAX_FILE_BYTES) {
      void response.body?.cancel().catch(() => {});
      throw tooLarge;
    }
    if (!response.body) return { bytes: new ArrayBuffer(0), version };
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await unlessCancelled(ctl, reader.read());
        if (done) break;
        size += value.byteLength;
        if (size > MAX_FILE_BYTES) throw tooLarge;
        chunks.push(value);
      }
    } catch (e) {
      void reader.cancel().catch(() => {});
      throw refusalOf(e, path);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.byteLength;
    }
    return { bytes: out.buffer, version };
  }

  /**
   * Answers one call; `read` hears each source it read, once it has (kept output and runs spec §2): a note or file at
   * the version the server answered with, a query by its path, and the block's own note apart, as its tables' hashes
   * (keeping the output writes the note, so its version can't say whether the tables changed).
   */
  async function handle(ctl: AbortController, call: string, args: unknown, read: (s: Source) => void): Promise<unknown> {
    if (!isObject(args)) throw bad("Arguments must be an object");
    switch (call) {
      case "note": {
        const { path, content, version } = await noteAt(ctl, resolvePath(args.path, deps.notePath));
        read(path === deps.notePath ? { kind: "this", ref: null, hash: null } : { kind: "read", path, version });
        const { frontmatter, body } = splitFrontmatter(content);
        return { path, frontmatter: frontmatterOf(content), text: frontmatter === null ? body : body.replace(/^\n+/, "") };
      }
      case "table":
      case "tables": {
        const target = args.note === undefined ? deps.notePath : resolvePath(args.note, deps.notePath);
        const ref = args.ref;
        if (call === "table") {
          const isIndex = typeof ref === "number" && Number.isInteger(ref) && ref >= 0;
          if (!isIndex && !(typeof ref === "string" && ref.length <= MAX_PATH && blockRef.test(ref))) throw bad("Table ref must be an index or a ^block id");
        }
        const { content, version } = await noteAt(ctl, target);
        const tables = tablesOf(splitFrontmatter(content).body);
        const own = target === deps.notePath;
        if (call === "tables") {
          const frames = tables.map((t) => t.frame);
          read(own ? { kind: "this", ref: "*", hash: frameHash(frames) } : { kind: "read", path: target, version });
          return frames;
        }
        const found = typeof ref === "number" ? tables[ref] : tables.find((t) => t.id === (ref as string).slice(1));
        if (!found) throw new Refusal("NotFound", `No table ${String(ref)} in ${target}`);
        read(own ? { kind: "this", ref: String(ref), hash: frameHash(found.frame) } : { kind: "read", path: target, version });
        return found.frame;
      }
      case "query": {
        const path = resolvePath(args.path, deps.notePath);
        if (args.view !== undefined && (typeof args.view !== "string" || args.view.length > MAX_PATH)) throw bad("View must be a text");
        if (!isObject(args.args)) throw bad("Query args must be an object of texts or lists of texts");
        const entries = Object.entries(args.args);
        if (entries.length > MAX_ARGS) throw bad("Too many query args");
        // No prototype: a name such as `__proto__` is an ordinary key.
        const params: Record<string, string | string[]> = Object.create(null);
        const item = (x: unknown): x is string => typeof x === "string" && x.length <= MAX_ITEM;
        for (const [k, v] of entries) {
          if (k.length > MAX_ITEM) throw bad("Query arg name is too long");
          if (item(v) || (Array.isArray(v) && v.length <= MAX_LIST && v.every(item))) params[k] = v;
          else throw bad("Query args must be an object of texts or lists of texts, up to 1,024 characters each");
        }
        if (ctl.signal.aborted) throw bad("Cancelled");
        // Search by meaning isn't open to Python blocks (spec §1): its text would go to the vault's embedding provider.
        const run = deps.run({ path, ...(args.view === undefined ? {} : { view: args.view }), args: params, rows: MAX_ROWS, meaning: false });
        const stop = () => run.stop();
        stops.add(stop);
        try {
          const outcome = await unlessCancelled(ctl, run.result);
          if ("failure" in outcome) {
            const { message, position } = outcome.failure;
            throw new Refusal("QueryFailed", position === null ? message : `${message} (at position ${position})`);
          }
          if ("stopped" in outcome) throw bad("Cancelled");
          if (outcome.run.total > MAX_ROWS) throw new Refusal("TooLarge", `The query has ${outcome.run.total} rows; Python takes at most 100,000`);
          read({ kind: "query", path });
          return frameOfRun(outcome.run);
        } finally {
          stops.delete(stop);
        }
      }
      default: {
        const path = resolvePath(args.path, deps.notePath);
        const { bytes, version } = await readFile(ctl, path);
        read({ kind: "read", path, version });
        return bytes;
      }
    }
  }

  return {
    async answer(raw, read = () => {}) {
      // Unknown extra fields in a call or its args are ignored, never forwarded.
      const id = isObject(raw) && Number.isSafeInteger(raw.id) && (raw.id as number) >= 0 ? (raw.id as number) : -1;
      const fail = (r: Refusal): Answer => ({ id, error: { kind: r.kind, message: r.message } });
      if (!isObject(raw) || id < 0 || typeof raw.call !== "string" || !calls.has(raw.call)) return fail(bad("Unknown call"));
      if (inFlight >= MAX_IN_FLIGHT) return fail(bad("Too many calls at once"));
      inFlight++;
      try {
        return { id, ok: await handle(controller, raw.call, raw.args, read) };
      } catch (e) {
        return fail(e instanceof Refusal ? e : bad("The call failed"));
      } finally {
        inFlight--;
      }
    },
    cancel() {
      const ended = controller;
      controller = new AbortController();
      for (const stop of stops) stop();
      stops.clear();
      ended.abort();
    },
  };
}

/**
 * The app's own reader of a file for the bridge: from the kept copy offline, else the API client (session end on a 401,
 * the copy's token, offline tracking). Offline the blob is read from the copy before the bound is checked: its bytes
 * are already local, so nothing is fetched past it.
 */
export async function responseOfFile(vault: string, path: string, signal: AbortSignal): Promise<Response> {
  if (offlineSource()) {
    const { data, response } = await fetchStoredFile(vault, path, {}, "blob", signal);
    return response.ok && data ? new Response(data as Blob) : new Response(null, { status: response.status });
  }
  const { response } = await api.GET("/api/files/{vault}/{path}", { params: { path: { vault, path } }, parseAs: "stream", signal });
  return response;
}
