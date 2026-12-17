// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";
import type { TreeFolder } from "../api/notes";
import { sendSetting } from "../settings/account";
import { keepsChoices } from "../state/deviceChoices";
import { useSession } from "../state/session";

/**
 * The tree's order (toolbars spec §5): by name, A to Z as the server sends it or Z to A; by last change or by creation,
 * newest or oldest first. `changed` and `created` are newest first.
 */
export type TreeOrder = "name" | "name-desc" | "changed" | "changed-asc" | "created" | "created-asc";

/** The orders as the Sort menu lists them, each named by `shell.treeOrder.<order>`. */
export const treeOrders: readonly TreeOrder[] = ["name", "name-desc", "changed", "changed-asc", "created", "created-asc"];

type Timed = { writtenAt?: string | null; createdAt?: string | null };

/** The time of a write or a creation, or none: what has none goes last, either way round. */
const timeOf = (at: string | null | undefined) => (at ? Date.parse(at) : NaN);

const byTime = (key: keyof Timed, newest: boolean) => (a: Timed, b: Timed) => {
  const [x, y] = [timeOf(a[key]), timeOf(b[key])];
  if (Number.isNaN(x) || Number.isNaN(y)) return Number(Number.isNaN(x)) - Number(Number.isNaN(y));
  return newest ? y - x : x - y;
};

/**
 * The tree in the order chosen. By last change a folder is as new as the newest write anywhere below it (the server's
 * `writtenAt` of the folder), by creation as old as the oldest file below it (its `createdAt`); an empty one without a
 * marker has no time and goes last; ties keep the name's order (a stable sort of the server's). The folders of a level
 * stay above its files: `rows` puts them first in any order. The `pinned` folders, the ones the app itself uses, come
 * first of their level in every order, in the order given, so they are always found in the same place.
 */
export function orderTree(root: TreeFolder, order: TreeOrder, pinned: readonly string[] = []): TreeFolder {
  const compare =
    order === "name" ? null : order === "name-desc" ? "reverse" : byTime(order.startsWith("created") ? "createdAt" : "writtenAt", !order.endsWith("-asc"));
  if (!compare && !pinned.length) return root;
  const arrange = <T extends Timed>(items: T[]) => (compare === "reverse" ? [...items].reverse() : compare ? [...items].sort(compare) : items);
  const rank = (f: TreeFolder) => {
    const i = pinned.indexOf(f.path);
    return i < 0 ? pinned.length : i;
  };
  const sorted = (folder: TreeFolder): TreeFolder => ({
    ...folder,
    folders: arrange(folder.folders.map(sorted)).sort((a, b) => rank(a) - rank(b)),
    notes: arrange(folder.notes),
  });
  return sorted(root);
}

/** Before orders were per vault, one for the whole device: a vault without its own still takes that one. */
const deviceKey = "kumbu.treeOrder";
const keyOf = (vault: string | null) => (vault ? `${deviceKey}.${vault}` : deviceKey);
const orders = new Set<string>(treeOrders);
const isOrder = (order: unknown): order is TreeOrder => typeof order === "string" && orders.has(order);

/** The orders not in storage: a discreet vault's (state/deviceChoices.ts), or any without storage. For the page only. */
const inPage = new Map<string, TreeOrder>();
const listeners = new Set<() => void>();

// The next person at the browser finds none, as in storage.
useSession.subscribe((s, before) => {
  if (before.user !== null && s.user?.id !== before.user.id) inPage.clear();
});

/** The order kept for `vault`; storage may be blocked, so every access is guarded. */
function storedOrder(vault: string | null): TreeOrder {
  const here = vault ? inPage.get(vault) : undefined;
  if (!keepsChoices(vault)) return here ?? "name";
  try {
    const value = localStorage.getItem(keyOf(vault)) ?? here ?? localStorage.getItem(deviceKey);
    return isOrder(value) ? value : "name";
  } catch {
    return here ?? "name";
  }
}

function keep(vault: string | null, order: TreeOrder) {
  let stored = false;
  if (keepsChoices(vault)) {
    try {
      localStorage.setItem(keyOf(vault), order);
      stored = true;
    } catch {
      // The order still applies for this visit.
    }
  }
  if (vault && stored) inPage.delete(vault);
  else if (vault) inPage.set(vault, order);
  listeners.forEach((l) => l());
}

/** Keeps the account's order of `vault` as this device's copy, without sending it. */
export function adoptTreeOrder(vault: string, order: unknown) {
  if (isOrder(order)) keep(vault, order);
}

/** The order of each vault that has its own on this device. */
export function deviceTreeOrders(): Record<string, TreeOrder> {
  const found: Record<string, TreeOrder> = Object.fromEntries(inPage);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const value = key?.startsWith(`${deviceKey}.`) ? localStorage.getItem(key) : null;
      if (isOrder(value)) found[key!.slice(deviceKey.length + 1)] = value;
    }
  } catch {
    // None stored.
  }
  return found;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/**
 * The order of `vault`'s tree, for each vault on its own and on every device the person signs in to
 * (settings/account.ts). A discreet vault's is sent too, sealed on the account, but kept here for the page only, and
 * one that can't be sent is lost with it.
 */
export function useTreeOrder(vault: string | null): [TreeOrder, (order: TreeOrder) => void] {
  const order = useSyncExternalStore(subscribe, () => storedOrder(vault));
  const choose = (next: TreeOrder) => {
    keep(vault, next);
    if (vault) sendSetting({ treeOrders: { [vault]: next } }, false, keepsChoices(vault));
  };
  return [order, choose];
}
