// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import type { TreeFolder } from "../api/notes";
import { keepsChoices } from "../state/deviceChoices";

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

/** The order this device chose last for `vault`; storage may be blocked, so every access is guarded. */
function storedOrder(vault: string | null): TreeOrder {
  if (!keepsChoices(vault)) return "name";
  try {
    const value = localStorage.getItem(keyOf(vault)) ?? localStorage.getItem(deviceKey);
    return value && orders.has(value) ? (value as TreeOrder) : "name";
  } catch {
    return "name";
  }
}

/** The order of `vault`'s tree, remembered on this device for each vault on its own. */
export function useTreeOrder(vault: string | null): [TreeOrder, (order: TreeOrder) => void] {
  const [chosen, setChosen] = useState<{ vault: string | null; order: TreeOrder }>(() => ({ vault, order: storedOrder(vault) }));
  // Another vault shown: its own order, read as it comes.
  const order = chosen.vault === vault ? chosen.order : storedOrder(vault);
  if (chosen.vault !== vault) setChosen({ vault, order });
  const choose = (next: TreeOrder) => {
    setChosen({ vault, order: next });
    // A discreet vault's order lasts as long as the page (state/deviceChoices.ts).
    if (!keepsChoices(vault)) return;
    try {
      localStorage.setItem(keyOf(vault), next);
    } catch {
      // The order still applies for this visit.
    }
  };
  return [order, choose];
}
