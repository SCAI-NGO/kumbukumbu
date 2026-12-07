// SPDX-License-Identifier: AGPL-3.0-or-later
// What another app shares to Kumbu² (ADR 0124): the manifest's share target posts it to /capture, which the worker
// keeps here, in a cache of its own, until the app has saved it into a vault; then it goes. The app reads it with a copy
// of its own (src/capture/shares.ts), since the worker is one file that imports none of the app; capture.test.ts holds
// the two to one format.

/** The cache the shares wait in: not the shell's (`kumbu-shell-…`), which a new build replaces. */
export const CAPTURE_CACHE = "kumbu-capture";

/** Where the share target posts, and the app's page that saves what came. */
export const CAPTURE_PATH = "/capture";

/** A share as it waits: its fields as the sending app gave them, and its files (`fileOf` reads each by its index). */
export type Shared = { id: string; at: string; title: string; text: string; url: string; files: { name: string; type: string }[] };

const key = (origin: string, id: string, file?: number) => new URL(`${CAPTURE_PATH}/${encodeURIComponent(id)}${file === undefined ? "" : `/${file}`}`, origin).href;

/** Keeps a share's form: its files first, then what lists it, so a share is listed only once it is whole. */
export async function keepShare(form: FormData, cache: Cache, id: string, at: Date, origin: string): Promise<void> {
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const files = form.getAll("files").filter((f): f is File => typeof f !== "string" && f.size > 0);
  for (const [i, file] of files.entries()) await cache.put(key(origin, id, i), new Response(file, { headers: { "Content-Type": file.type || "application/octet-stream" } }));
  const shared: Shared = {
    id,
    at: at.toISOString(),
    title: field("title"),
    text: field("text"),
    url: field("url"),
    files: files.map((f) => ({ name: f.name || "Shared file", type: f.type || "application/octet-stream" })),
  };
  await cache.put(key(origin, id), new Response(JSON.stringify(shared), { headers: { "Content-Type": "application/json" } }));
}
