// SPDX-License-Identifier: AGPL-3.0-or-later
// The shares the worker keeps (sw/capture.ts, ADR 0124), as the /capture page reads them: a copy of its format, since
// the worker imports none of the app; sw/capture.test.ts holds the two to one format.

/** The cache the shares wait in, `CAPTURE_CACHE` of sw/capture.ts. */
export const CAPTURE_CACHE = "kumbu-capture";

/** The vault shared items go to, chosen once on this device by the user signed in. */
export const CAPTURE_VAULT = "kumbu.capture.vault";

/**
 * Forgets what waits and the vault chosen (L10-12): at a session's end, so that the next person at the device is
 * neither shown the shares nor has them saved into a vault of the same name. Storage may be blocked: then there is none.
 */
export function forgetCaptures(): void {
  try {
    localStorage.removeItem(CAPTURE_VAULT);
  } catch {
    // Nothing is stored.
  }
  if (typeof caches !== "undefined") void caches.delete(CAPTURE_CACHE).catch(() => {});
}

/** A share as it waits: its fields as the sending app gave them, and its files (`fileOf` reads each by its index). */
export type Shared = { id: string; at: string; title: string; text: string; url: string; files: { name: string; type: string }[] };

const key = (origin: string, id: string, file?: number) => new URL(`/capture/${encodeURIComponent(id)}${file === undefined ? "" : `/${file}`}`, origin).href;

/** The shares waiting, oldest first. */
export async function sharesIn(cache: Cache, origin: string): Promise<Shared[]> {
  const listed = (await cache.keys()).filter((r) => /^\/capture\/[^/]+$/.test(new URL(r.url).pathname) && new URL(r.url).origin === origin);
  const shares = await Promise.all(listed.map(async (r) => (await (await cache.match(r))?.json()) as Shared | undefined));
  return shares.filter((s): s is Shared => !!s).sort((a, b) => a.at.localeCompare(b.at));
}

/** A share's file by its index, with its type; null when it is gone. */
export async function fileOf(cache: Cache, id: string, index: number, origin: string): Promise<Blob | null> {
  return (await (await cache.match(key(origin, id, index)))?.blob()) ?? null;
}

/** A share saved or dismissed: it and its files go. */
export async function dropShare(cache: Cache, share: Shared, origin: string): Promise<void> {
  await cache.delete(key(origin, share.id));
  await Promise.all(share.files.map((_, i) => cache.delete(key(origin, share.id, i))));
}
