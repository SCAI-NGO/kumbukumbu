// SPDX-License-Identifier: AGPL-3.0-or-later
// The app shell's service worker (offline mode spec §3, §10): keeps one build's files, so the app opens without a
// connection, and nothing else. Built as /sw.js by vite.config.ts, which writes the build's list into it, each file
// with its SHA-256 and type: a kept file is served only while its bytes are the build's, with headers of the
// worker's own (kept.ts).
import { asset, type Listed, page, pyodideFile } from "./kept";
import { route } from "./shell";
import { CAPTURE_CACHE, CAPTURE_PATH, keepShare } from "./capture";

declare const self: ServiceWorkerGlobalScope;

/** Pyodide's folder and files with their SHA-256, as the build lists them (vite.config.ts, scripts/pyodide.mjs). */
declare const __PYODIDE__: string;
declare const __PYODIDE_FILES__: { name: string; sha256: string }[];
const pyodideDigests: Record<string, string> = Object.fromEntries(__PYODIDE_FILES__.map((f) => [__PYODIDE__ + f.name, f.sha256]));

/** Written by the build: the cache's name, from the content of the files it lists, and those files with their SHA-256 and type. */
const shell = "__KUMBU_SHELL__" as unknown as { name: string; files: Record<string, Listed> };
const paths = Object.keys(shell.files);
const files = new Set(paths);
const prefix = "kumbu-shell-";

// A new build takes over at once, not when every tab is closed: pages come from the network first, so a tab still
// on the old build loses nothing it has, and its next reload is the new build (the update flow, web/src/update).
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(shell.name)
      // index.html is served `no-cache`, so this is the server's; the rest are named by their content.
      .then((cache) => cache.addAll(paths))
      .then(() => self.skipWaiting()),
  );
});

// Only one build is kept: the older ones go once this one is in place.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith(prefix) && n !== shell.name).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  switch (route(request, self.location.origin, files)) {
    case "asset": {
      const path = new URL(request.url).pathname;
      event.respondWith(caches.open(shell.name).then((cache) => asset(cache, path, shell.files[path]!, () => fetch(request))));
      break;
    }
    case "pyodide":
      event.respondWith(pyodideFile(caches, new URL(request.url).pathname, () => fetch(request), pyodideDigests));
      break;
    case "page":
      event.respondWith(caches.open(shell.name).then((cache) => page(cache, shell.files["/index.html"]!, () => fetch(request))));
      break;
    case "capture":
      event.respondWith(capture(request));
      break;
  }
});

/**
 * A share from another app (ADR 0124, 0159): kept, then the app's /capture page, which shows it and saves it into a
 * vault on a tap. One past the caps is dropped, and the page says so (`?full`). A form that can't be read leaves
 * nothing, and the page says that nothing came.
 */
async function capture(request: Request): Promise<Response> {
  const origin = self.location.origin;
  let kept = true;
  try {
    kept = await keepShare(await request.formData(), await caches.open(CAPTURE_CACHE), crypto.randomUUID(), new Date(), origin);
  } catch {
    // Nothing kept: the page shows what is waiting, if anything.
  }
  return Response.redirect(new URL(kept ? CAPTURE_PATH : `${CAPTURE_PATH}?full`, origin).href, 303);
}
