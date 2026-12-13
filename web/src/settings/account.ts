// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The settings that follow the person from device to device (account settings design §3, §5), as
 * `GET /api/account/settings` answers them: null, or empty, for what was never chosen. The device keeps a copy of each
 * under its old key; the account is the truth. This module only sends: it imports none of the settings, so each of them
 * can send its changes without a cycle; `sync.ts` reads the account at the start.
 */
export type AccountSettings = {
  language: string | null;
  voice: string | null;
  skinTone: string | null;
  csvDelimiter: string | null;
  autoRefresh: boolean | null;
  treeOrders: Record<string, string>;
  discoveriesSeen: string[];
};

export type Scalar = "language" | "voice" | "skinTone" | "csvDelimiter" | "autoRefresh";

/** What `PATCH /api/account/settings` takes: the settings it names; the tree orders of the vaults named; hashes to add. */
export type SettingsChange = { [K in Scalar]?: AccountSettings[K] } & { treeOrders?: Record<string, string | null>; discoveriesSeen?: string[] };

/** The changes this device couldn't send yet, by name (`treeOrders.<vault>` for a tree's order): until sent, the device's value wins. */
const PENDING = "kumbu.settings.pending";

export function pendingSettings(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(PENDING) ?? "[]") as unknown;
    return Array.isArray(stored) ? stored.filter((n): n is string => typeof n === "string") : [];
  } catch {
    return [];
  }
}

function keepPending(names: string[]) {
  try {
    if (names.length) localStorage.setItem(PENDING, JSON.stringify(names));
    else localStorage.removeItem(PENDING);
  } catch {
    // Without storage the change is lost with the page, as the setting's copy is.
  }
}

export const markPending = (names: string[]) => keepPending([...new Set([...pendingSettings(), ...names])]);
export const unmarkPending = (names: string[]) => keepPending(pendingSettings().filter((n) => !names.includes(n)));

/** The names a change marks pending. Never the discoveries: the next start sends every one the account lacks. */
export const namesOf = (change: SettingsChange) => [
  ...Object.keys(change).filter((k) => k !== "treeOrders" && k !== "discoveriesSeen"),
  ...Object.keys(change.treeOrders ?? {}).map((vault) => `treeOrders.${vault}`),
];

type Send = (change: SettingsChange, own: boolean) => Promise<unknown>;

let send: Send | null = null;
/** One write after the other, so the last change is the one the account keeps. */
let queue: Promise<unknown> = Promise.resolve();

/** Set once the account is read (`sync.ts`), taken away when the session ends: until then a change waits as pending. */
export function sendSettingsWith(fn: Send | null) {
  send = fn;
}

/** Whose settings this page has read (or tried to): once per user and page load. */
let syncedFor: string | null = null;

/** Whether `userId`'s settings are still to be read on this page; from now on they aren't. */
export function claimSync(userId: string): boolean {
  if (syncedFor === userId) return false;
  syncedFor = userId;
  return true;
}

/** As on a new page, and on a session's end: nothing is sent until the account is read again. */
export function forgetAccountSync() {
  syncedFor = null;
  send = null;
}

/**
 * The server refuses a whole write for one value it won't take (400), such as the order of a vault renamed meanwhile:
 * each tree order goes on its own, so such a name can't hold back the rest.
 */
function parts(change: SettingsChange): SettingsChange[] {
  const { treeOrders, ...rest } = change;
  const orders = Object.entries(treeOrders ?? {}).map(([vault, order]) => ({ treeOrders: { [vault]: order } }));
  return Object.keys(rest).length ? [rest, ...orders] : orders;
}

/** Refused for what it says (400): sent again it would be refused again. Offline, a 5xx or a conflict may pass later. */
const refused = (e: unknown) => (e as { status?: unknown } | null)?.status === 400;

/**
 * Sends a change the person made, already applied and in the device's copy. One that can't go (signed out, offline, an
 * error) is pending, and goes at the next start; one the server refuses is dropped. The app's `own` write, at the
 * start, leaves pending as it is unless refused.
 */
export function sendSetting(change: SettingsChange, own = false): void {
  const sending = send;
  if (!sending) return own ? undefined : markPending(namesOf(change));
  for (const part of parts(change)) {
    const names = namesOf(part);
    queue = queue.then(() =>
      sending(part, own).then(
        () => unmarkPending(names),
        (e: unknown) => (refused(e) ? unmarkPending(names) : own ? undefined : markPending(names)),
      ),
    );
  }
}
