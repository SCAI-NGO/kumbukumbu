// SPDX-License-Identifier: AGPL-3.0-or-later
// The shares the worker keeps (sw/capture.ts, ADR 0124), as the /capture page reads them: a copy of its format, since
// the worker imports none of the app; sw/capture.test.ts holds the two to one format.

/** The cache the shares wait in, `CAPTURE_CACHE` of sw/capture.ts. */
export const CAPTURE_CACHE = "kumbu-capture";

/** How much may wait, `MAX_SHARES` and `MAX_SHARE_BYTES` of sw/capture.ts (ADR 0162). */
export const MAX_SHARES = 20;
export const MAX_SHARE_BYTES = 100 * 1024 * 1024;

/** The vault shared items go to, chosen on this device by the user signed in and preselected next time. */
export const CAPTURE_VAULT = "kumbu.capture.vault";

/** The notes shared items went to last, per vault (capture/targets.ts). */
export const CAPTURE_TARGETS = "kumbu.capture.targets";

/**
 * Forgets what waits, the vault chosen and the notes used last (L10-12): at a session's end, so that the next person at the device is
 * neither shown the shares nor has them saved into a vault of the same name. Storage may be blocked: then there is none.
 */
export function forgetCaptures(): void {
  try {
    localStorage.removeItem(CAPTURE_VAULT);
    localStorage.removeItem(CAPTURE_TARGETS);
  } catch {
    // Nothing is stored.
  }
  if (typeof caches !== "undefined") void caches.delete(CAPTURE_CACHE).catch(() => {});
}

/** Forgets the vault chosen and the notes used last of `vaults`, once they are known to be discreet or hidden again. */
export function forgetCaptureVaults(vaults: ReadonlySet<string>): void {
  try {
    const chosen = localStorage.getItem(CAPTURE_VAULT);
    if ([...vaults].some((v) => JSON.stringify(v) === chosen)) localStorage.removeItem(CAPTURE_VAULT);
    const targets: unknown = JSON.parse(localStorage.getItem(CAPTURE_TARGETS) ?? "null");
    if (typeof targets !== "object" || targets === null || !Object.keys(targets).some((v) => vaults.has(v))) return;
    localStorage.setItem(CAPTURE_TARGETS, JSON.stringify(Object.fromEntries(Object.entries(targets).filter(([v]) => !vaults.has(v)))));
  } catch {
    // Nothing is stored, or nothing readable: the page reads that as none.
  }
}

/** A share as it waits: its fields as the sending app gave them, and its files (`fileOf` reads each by its index). */
export type Shared = { id: string; at: string; title: string; text: string; url: string; files: { name: string; type: string; size: number }[] };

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
