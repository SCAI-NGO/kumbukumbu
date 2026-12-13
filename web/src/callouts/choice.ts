// SPDX-License-Identifier: AGPL-3.0-or-later
import { create } from "zustand";
import { sendSetting } from "../settings/account";

const key = "kumbu.callouts";

/** Whether Callouts shows open questions only, per device as the tree's sort is; on until chosen otherwise. A choice of
 * the earlier filters (types and a status) starts afresh with it on. */
export function readOpenOnly(): boolean {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "null") as { openOnly?: unknown } | null;
    return typeof stored?.openOnly === "boolean" ? stored.openOnly : true;
  } catch {
    return true;
  }
}

export function keepOpenOnly(openOnly: boolean) {
  try {
    localStorage.setItem(key, JSON.stringify({ openOnly }));
  } catch {
    // Storage refused (a private window): the choice lasts as long as the page.
  }
}

const seenKey = "kumbu.discoveries.seen";
/** As many as are kept: the oldest go first. */
const KEPT = 500;

/**
 * A discovery by its report and hypothesis, as a 32-bit FNV-1a hash: the device keeps which ones were opened without
 * any note's or vault's name, which a discreet vault's must never leave there.
 */
export function discoveryKey(path: string, hypothesis: string): string {
  let hash = 0x811c9dc5;
  for (const c of `${path}\n${hypothesis}`) {
    hash ^= c.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

function readSeen(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(seenKey) ?? "[]") as unknown;
    return Array.isArray(stored) ? stored.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function keepSeen(seen: string[]) {
  try {
    localStorage.setItem(seenKey, JSON.stringify(seen));
  } catch {
    // Storage refused: new again on the next visit, unless the account has it.
  }
}

/**
 * The discoveries opened, on any device the person signs in to (settings/account.ts; only the hashes): "new" until
 * then, in Callouts and in the Me window's count. `adopt` adds the account's to this device's copy, without sending.
 */
export const useSeen = create<{ seen: Set<string>; see(key: string): void; adopt(keys: string[]): void }>((set, get) => ({
  seen: new Set(readSeen()),
  see(key) {
    if (get().seen.has(key)) return;
    const seen = [...get().seen, key].slice(-KEPT);
    keepSeen(seen);
    set({ seen: new Set(seen) });
    sendSetting({ discoveriesSeen: [key] });
  },
  adopt(keys) {
    const added = keys.filter((k) => typeof k === "string" && !get().seen.has(k));
    if (!added.length) return;
    const seen = [...get().seen, ...added].slice(-KEPT);
    keepSeen(seen);
    set({ seen: new Set(seen) });
  },
}));
