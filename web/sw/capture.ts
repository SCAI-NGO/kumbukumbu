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
export type Shared = { id: string; at: string; title: string; text: string; url: string; files: { name: string; type: string; size: number }[] };

/**
 * How much may wait (ADR 0159): enough for a day's sharing, little enough that a burst of shares can't fill the device.
 * A share past either is dropped whole, and the page says so.
 */
export const MAX_SHARES = 20;
export const MAX_SHARE_BYTES = 100 * 1024 * 1024;

const key = (origin: string, id: string, file?: number) => new URL(`${CAPTURE_PATH}/${encodeURIComponent(id)}${file === undefined ? "" : `/${file}`}`, origin).href;

/** The shares waiting, as they are listed. */
async function waiting(cache: Cache, origin: string): Promise<Shared[]> {
  const listed = (await cache.keys()).filter((r) => new URL(r.url).origin === origin && /^\/capture\/[^/]+$/.test(new URL(r.url).pathname));
  const shares = await Promise.all(listed.map(async (r) => (await (await cache.match(r))?.json()) as Shared | undefined));
  return shares.filter((s): s is Shared => !!s);
}

/**
 * Keeps a share's form: its files first, then what lists it, so a share is listed only once it is whole. False, keeping
 * nothing, when it would make more than `MAX_SHARES` shares or `MAX_SHARE_BYTES` of files wait.
 */
export async function keepShare(form: FormData, cache: Cache, id: string, at: Date, origin: string): Promise<boolean> {
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const files = form.getAll("files").filter((f): f is File => typeof f !== "string" && f.size > 0);
  const before = await waiting(cache, origin);
  const bytes = [...before.flatMap((s) => s.files), ...files].reduce((sum, f) => sum + f.size, 0);
  if (before.length >= MAX_SHARES || bytes > MAX_SHARE_BYTES) return false;
  for (const [i, file] of files.entries()) await cache.put(key(origin, id, i), new Response(file, { headers: { "Content-Type": file.type || "application/octet-stream" } }));
  const shared: Shared = {
    id,
    at: at.toISOString(),
    title: field("title"),
    text: field("text"),
    url: field("url"),
    files: files.map((f) => ({ name: f.name || "Shared file", type: f.type || "application/octet-stream", size: f.size })),
  };
  await cache.put(key(origin, id), new Response(JSON.stringify(shared), { headers: { "Content-Type": "application/json" } }));
  return true;
}
