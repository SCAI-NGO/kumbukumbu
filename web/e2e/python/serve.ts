// SPDX-License-Identifier: AGPL-3.0-or-later
// `pnpm test:python`'s server: the built app (web/dist, with Pyodide from scripts/pyodide.mjs) served as the Kumbu²
// server serves it (Program.cs, Api/Security.cs): the same cache headers and the policy by path, the Python policy on
// the Python worker's script and Pyodide's files. Its /api is a stand-in for one signed-in user with the vault Work,
// whose notes and files a test sets through POST /__notes; every other call answers 404. GET /__seen lists what was asked since.
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { appPolicy, isKdfWorker, isPythonWorker, kdfWorkerPolicy, pythonWorkerPolicy } from "../../sw/policy.ts";

const port = Number(process.env.PORT ?? 5181);
const root = join(import.meta.dirname, "../../dist");
if (!existsSync(join(root, "index.html"))) throw new Error("No build in web/dist: run `pnpm build` first.");

const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".zip": "application/zip",
  ".whl": "application/zip",
};

const session = {
  user: { id: "u1", username: "ada", display: "Ada", role: "user" },
  previousSignInAt: null,
  passwordWindowOpen: false,
  publishEnabled: false,
  pythonEnabled: true,
  storageLimited: false,
  maxFileBytes: 50 * 1024 * 1024,
  discreet: { revealed: false, until: null },
};
const vault = {
  id: "v1",
  name: "Work",
  notes: 1,
  embeddings: "none",
  pending: false,
  canWrite: true,
  level: "owner",
  shared: false,
  providerChanged: false,
  ownerInactive: false,
  discreet: false,
};

/** The vault's notes by path (`/Work/plan.md`), as the last POST /__notes set them. */
let notes: Record<string, string> = {};
/** Every request's path and query since the notes were set. */
let seen: string[] = [];

const json = (response: import("node:http").ServerResponse, status: number, body: unknown) => {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(body));
};

createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (path === "/__seen") return json(response, 200, seen);
  seen.push(request.url ?? "/");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Content-Security-Policy", isKdfWorker(path) ? kdfWorkerPolicy : isPythonWorker(path) ? pythonWorkerPolicy : appPolicy);
  if (path === "/__notes" && request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      notes = JSON.parse(body);
      seen = [];
      response.end();
    });
    return;
  }
  if (path.startsWith("/api/")) {
    response.setHeader("Cache-Control", "no-store");
    if (request.method !== "GET") return json(response, 404, { error: "Not here." });
    if (path === "/api/session") return json(response, 200, session);
    if (path === "/api/vaults") return json(response, 200, [vault]);
    // A file of the vault (kumbu.file, kumbu.use): what /__notes set at its path, as bytes.
    const file = /^\/api\/files\/Work(\/.+)$/.exec(path)?.[1];
    const fileContent = file === undefined ? undefined : notes[`/Work${decodeURIComponent(file)}`];
    if (fileContent !== undefined) {
      const body = Buffer.from(fileContent, "utf8");
      response.setHeader("Content-Type", "application/octet-stream");
      response.setHeader("Content-Length", String(body.length));
      return response.end(body);
    }
    const note = /^\/api\/notes(\/Work\/.+)$/.exec(path)?.[1];
    const content = note === undefined ? undefined : notes[decodeURIComponent(note)];
    if (content !== undefined) {
      return json(response, 200, {
        path: decodeURIComponent(note!),
        content,
        version: "1",
        lastWriter: "ada",
        lastWriteAt: "2026-11-30T09:00:00Z",
        current: true,
      });
    }
    return json(response, 404, { error: "Not found." });
  }
  const file = normalize(join(root, path === "/" ? "index.html" : path));
  const found = file.startsWith(root) && existsSync(file) && statSync(file).isFile();
  if (!found && path.startsWith("/assets/")) {
    response.statusCode = 404;
    return response.end();
  }
  const served = found ? file : join(root, "index.html");
  response.setHeader("Cache-Control", path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
  response.setHeader("Content-Type", types[extname(served)] ?? "application/octet-stream");
  response.end(readFileSync(served));
}).listen(port, "localhost");
