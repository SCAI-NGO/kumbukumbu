// SPDX-License-Identifier: AGPL-3.0-or-later
// What the app shell's service worker keeps and answers (offline mode spec §3, §4.5): the app's own built files,
// never a note, an attachment or an API answer. Shared by the worker (sw/worker.ts) and the build that lists its
// files (vite.config.ts), so it uses nothing of the DOM or of Node.

/** The version folder of a Pyodide file, `314.0.8` for `/assets/pyodide-314.0.8/pyodide.mjs`; undefined for any other path. */
export function pyodideVersion(path: string): string | undefined {
  return /^\/assets\/pyodide-([^/]+)\/.+/.exec(path)?.[1];
}

/**
 * The files to keep, from the build's file names and the public folder's: the app's page and everything under
 * /assets. Not Pyodide's files (assets/pyodide-<version>/, tens of megabytes the app needs only when a note runs Python):
 * those are kept at their first use (kept.ts). Not the reader and skill pages (s.html, k.html), which strangers open and which are never cached, nor the
 * worker itself. Not the .woff and .ttf fonts: every browser with service workers takes the .woff2 the CSS names first.
 */
export function precache(built: readonly string[], publicFiles: readonly string[]): string[] {
  const assets = built.filter((name) => name.startsWith("assets/") && !name.startsWith("assets/pyodide-") && !/\.(woff|ttf)$/.test(name));
  return ["/index.html", ...assets.map((name) => `/${name}`), ...publicFiles.map((name) => `/${name}`)];
}

// The types the server gives the kept files' extensions (ASP.NET's static files), which the worker answers them with.
const types: Record<string, string> = {
  html: "text/html",
  js: "text/javascript",
  mjs: "text/javascript",
  css: "text/css",
  json: "application/json",
  woff2: "font/woff2",
  svg: "image/svg+xml",
  png: "image/png",
  webmanifest: "application/manifest+json",
};

/** The content type of a kept file, for the build's list; a file of another kind stops the build rather than go untyped. */
export function contentType(path: string): string {
  const type = types[path.slice(path.lastIndexOf(".") + 1)];
  if (type === undefined) throw new Error(`The app shell's worker has no content type for ${path}.`);
  return type;
}

/** What the worker does with a request: answer it from the cache, try the network for a page first, or stay out. */
export type Route = "asset" | "pyodide" | "page" | "capture" | null;

// Paths the server answers itself, never with the app's page: a navigation there (an attachment opened in a tab of
// its own, an MCP client's sign-in, the reader page) goes to the server untouched.
const serverPaths = /^\/(api|mcp|oauth|\.well-known|dav|healthz|s|k|sw\.js)(\/|\.|\?|$)/;

function fromHere(referrer: string, origin: string): boolean {
  if (referrer === "") return true;
  try {
    return new URL(referrer).origin === origin;
  } catch {
    return false;
  }
}

/**
 * Only GETs of this origin, and a share's POST to /capture. A kept file comes from the cache; a page of the app (a navigation to any other path,
 * which the server answers with index.html) from the network first. Everything else, the API above all, the worker
 * never touches, so its answers stay `no-store` and nothing of a note is kept by it.
 */
export function route(request: { url: string; mode: RequestMode; method: string; referrer: string }, origin: string, shell: ReadonlySet<string>): Route {
  const url = new URL(request.url);
  // What another app shares (the manifest's share target, ADR 0124): kept for the app's /capture page. The system's
  // share sheet sends no referrer; a form another site posts usually names that site, and is left alone (ADR 0159).
  if (request.method === "POST") return url.origin === origin && url.pathname === "/capture" && fromHere(request.referrer, origin) ? "capture" : null;
  if (request.method !== "GET") return null;
  if (url.origin !== origin || serverPaths.test(url.pathname)) return null;
  if (request.mode === "navigate") return "page";
  if (pyodideVersion(url.pathname) !== undefined) return "pyodide";
  return url.pathname !== "/index.html" && shell.has(url.pathname) ? "asset" : null;
}
