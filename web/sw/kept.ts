// SPDX-License-Identifier: AGPL-3.0-or-later
// The app shell's kept files, checked before they are served. Any page of the origin can write the worker's cache
// (CacheStorage is the origin's, not the worker's), so a file kept there is served only while its bytes are the ones
// the build listed; the list lives in the worker's own script, which the browser keeps and compares with the
// server's, out of any page's reach. The worker answers with those bytes and headers of its own, never with the
// response it found in the cache.
import { appPolicy, isKdfWorker, isPythonWorker, kdfWorkerPolicy, pythonWorkerPolicy } from "./policy";
import { pyodideVersion } from "./shell";

/** SHA-256 of `bytes`, in hex, as the build writes it into the worker (vite.config.ts). */
export async function sha256(bytes: BufferSource): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** One build's cache, opened, by path. */
export interface Kept {
  match(path: string): Promise<Response | undefined>;
  put(path: string, response: Response): Promise<void>;
  delete(path: string): Promise<boolean>;
}

/** A file as the build lists it (vite.config.ts): its SHA-256 and the content type the server gives it. */
export interface Listed {
  sha256: string;
  type: string;
}

const isBuilds = async (status: number, bytes: ArrayBuffer, file: Listed) => status === 200 && (await sha256(bytes)) === file.sha256;

/**
 * The worker's own answer for `path`: the checked bytes, with the headers the server gives a file of the app
 * (Api/Security.cs), never those of the answer they came in. A new response has no URL, so the request's is the
 * base its relative imports resolve against.
 */
function withHeaders(path: string, bytes: ArrayBuffer, type: string): Response {
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": isKdfWorker(path) ? kdfWorkerPolicy : isPythonWorker(path) ? pythonWorkerPolicy : appPolicy,
    },
  });
}

/** The kept answer for `path` if it is the build's; one that isn't is deleted, so nothing serves it again. */
async function checked(cache: Kept, path: string, file: Listed): Promise<Response | undefined> {
  const kept = await cache.match(path);
  if (kept === undefined) return undefined;
  const bytes = await kept.arrayBuffer();
  if (await isBuilds(kept.status, bytes, file)) return withHeaders(path, bytes, file.type);
  await cache.delete(path);
  return undefined;
}

/**
 * A file of the build: kept, if it is the build's; else the network's, which is kept again when it is. Without a
 * network, the error response a failed fetch is, so the browser gets an answer and nothing is left uncaught.
 */
export async function asset(cache: Kept, path: string, file: Listed, fetchIt: () => Promise<Response>): Promise<Response> {
  const kept = await checked(cache, path, file);
  if (kept !== undefined) return kept;
  const fresh = await fetchIt().catch(() => Response.error());
  const bytes = await fresh.clone().arrayBuffer();
  if (!(await isBuilds(fresh.status, bytes, file))) return fresh;
  await cache.put(path, withHeaders(path, bytes, file.type));
  return withHeaders(path, bytes, file.type);
}

/** The kept app page, for a start without a network, if it is the build's. */
export const keptPage = (cache: Kept, file: Listed): Promise<Response | undefined> => checked(cache, "/index.html", file);

/**
 * A page of the app: the server's whenever it answers, an error page included, so an online reload is always the
 * server's build; the kept one only when there is no network at all, and only if it is the build's; else the error
 * response a failed fetch is.
 */
export async function page(cache: Kept, file: Listed, fetchIt: () => Promise<Response>): Promise<Response> {
  try {
    return await fetchIt();
  } catch {
    return (await keptPage(cache, file)) ?? Response.error();
  }
}

/** The origin's CacheStorage, as far as the Pyodide files need it. */
export interface PyodideStore {
  open(name: string): Promise<Kept>;
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
}

// The types the server gives the files of Pyodide (ASP.NET's static files); the one it doesn't know is served as bytes.
const pyodideTypes: Record<string, string> = {
  js: "text/javascript",
  mjs: "text/javascript",
  wasm: "application/wasm",
  json: "application/json",
  zip: "application/zip",
};
const pyodideType = (path: string) => pyodideTypes[path.slice(path.lastIndexOf(".") + 1)] ?? "application/octet-stream";

/**
 * A file of Pyodide, checked against the SHA-256 the build lists for it (`digests`, by path): any page of the origin
 * can write the cache it is kept in, and the Python worker runs `pyodide.mjs` and `pyodide.asm.mjs` as they come from
 * here. Kept at its first fetch in the cache of its version, `kumbu-pyodide-<version>`, and served from there
 * afterwards, with headers of the worker's own and the Python policy. A kept file that isn't the build's is deleted
 * and fetched again; fetched bytes that aren't the build's answer 503 and are not kept. A file the build doesn't list
 * is passed on from the network and never kept. Once a file of a version is kept, the caches of other versions are
 * deleted, so only the version in use stays. A file of another status than 200 is passed on and not kept.
 */
export async function pyodideFile(
  store: PyodideStore,
  path: string,
  fetchIt: () => Promise<Response>,
  digests: Record<string, string>,
): Promise<Response> {
  const expected = Object.hasOwn(digests, path) ? digests[path] : undefined;
  if (expected === undefined) return fetchIt().catch(() => Response.error());
  const name = `kumbu-pyodide-${pyodideVersion(path)}`;
  // Opened only to put: opening creates the cache, and a failed fetch leaves none behind.
  const names = await store.keys();
  if (names.includes(name)) {
    const cache = await store.open(name);
    const kept = await cache.match(path);
    if (kept?.status === 200) {
      const bytes = await kept.arrayBuffer();
      if ((await sha256(bytes)) === expected) return withHeaders(path, bytes, pyodideType(path));
      await cache.delete(path);
    }
  }
  const fresh = await fetchIt().catch(() => Response.error());
  if (fresh.status !== 200) return fresh;
  const bytes = await fresh.arrayBuffer();
  if ((await sha256(bytes)) !== expected) return new Response(null, { status: 503 });
  const answer = withHeaders(path, bytes, pyodideType(path));
  // Keeping is an extra: a full quota must not stop Python, whose file the network answered well.
  try {
    await (await store.open(name)).put(path, answer.clone());
    await Promise.all(names.filter((n) => n.startsWith("kumbu-pyodide-") && n !== name).map((n) => store.delete(n)));
  } catch {
    // Not kept; the next start fetches it again.
  }
  return answer;
}
