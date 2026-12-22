// SPDX-License-Identifier: AGPL-3.0-or-later
// What this device keeps of a vault, as its page's On this device tab says it (UX package spec §11.5): the switch
// "Keep {vault} on this device" and the line under it, "All N notes are here", "M of N notes are here so far" or
// "Opens only while you're online". Since 0.9.0 the one place a vault's copy shows; Settings, This device has none.
import { expect, type BrowserContext, type Page } from "@playwright/test";

export const vaultDevicePage = (vault: string) => `/settings/vaults/${encodeURIComponent(vault)}/on-this-device`;

/** The vault's switch on its page. */
export const keepVaultSwitch = (page: Page, vault: string) => page.getByRole("switch", { name: `Keep ${vault} on this device` });

/** The line under the switch. */
export const deviceLine = (page: Page) => page.getByText(/^(All [\d,]+ notes? are here|[\d,]+ of [\d,]+ notes? are here so far|Opens only while you're online)$/);

/** The line of `vault`'s page, loaded afresh (online a load opens the copy again with the slot's key). */
export async function deviceLineOf(page: Page, vault: string): Promise<string> {
  // In Firefox the app's own navigation may cut a load off (NS_BINDING_ABORTED), which is no answer either way.
  await page.goto(vaultDevicePage(vault)).catch(() => {});
  return ((await deviceLine(page).innerText({ timeout: 5_000 }).catch(() => "")) || "").replace(/\s+/g, " ");
}

/** Until every note of `vault` is on this device: "All N notes are here", N at least 1. */
export async function untilHeld(page: Page, vault: string, timeout = 30_000) {
  await expect
    .poll(() => deviceLineOf(page, vault), { message: `every note of ${vault} is on this device`, timeout, intervals: [500, 1000, 2000] })
    .toMatch(/^All [1-9][\d,]* notes? are here$/);
}

/** "Attachments here: 45.2 KB" on This device's Attachments tab, in MiB (storageText's binary units); NaN without one. */
export async function attachmentsHereMiB(page: Page): Promise<number> {
  await page.goto("/settings/this-device/attachments").catch(() => {});
  const line = await page.getByText(/^Attachments here: /).innerText({ timeout: 5_000 }).catch(() => "");
  const m = line.replace(/\s+/g, " ").match(/: ([\d.]+) (B|KB|MB|GB)$/);
  if (!m) return NaN;
  return Number(m[1]) * { B: 1 / 1024 ** 2, KB: 1 / 1024, MB: 1, GB: 1024 }[m[2] as "B" | "KB" | "MB" | "GB"];
}

const followed = new WeakMap<BrowserContext, { loaded: number; opened: number }>();
let tick = 0;

/**
 * Follows the context's page loads and its copy's contacts with Kumbu² (POST /api/account/mirror-slots/contact). Online,
 * a load opens the copy again with the slot's key in two contacts: the first brings the key, and the second, once the
 * copy is open, says how many changes wait in it. A network lost before that leaves the copy shut, and offline writes
 * have nowhere to go. Opening it once took 1.4 s in Firefox beside another test, so only the second counts.
 */
export function followCopy(context: BrowserContext) {
  if (followed.has(context)) return;
  const seen = { loaded: 0, opened: 0 };
  followed.set(context, seen);
  context.on("request", (r) => {
    // A service worker's own requests have no frame.
    if (r.serviceWorker() === null && r.isNavigationRequest() && r.resourceType() === "document" && r.frame() === r.frame().page().mainFrame()) seen.loaded = ++tick;
  });
  context.on("response", (r) => {
    if (r.url().endsWith("/api/account/mirror-slots/contact") && r.ok() && r.request().postData()?.includes('"waiting"')) seen.opened = ++tick;
  });
}

/** Until the copy followed has opened again since the last load (no wait where none is followed). */
export async function untilCopyOpen(context: BrowserContext) {
  const seen = followed.get(context);
  if (seen === undefined) return;
  await expect.poll(() => seen.opened > seen.loaded, { message: "the copy opened again after the last load" }).toBe(true);
  // The tab holds the copy a moment after the answer.
  await new Promise((resolve) => setTimeout(resolve, 300));
}
