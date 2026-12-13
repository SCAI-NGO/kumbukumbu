// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { MenuItem } from "../Menu";
import { titleRank } from "../../palette/levels";

/** What a row offers to do: its one primary action, as a button. */
export type Action = {
  label: string;
  onSelect(): void;
  /** The thing to do now ("Update copy"): an accent button, and the row counts as one that needs doing (spec §0.11). */
  now?: boolean;
  /** An accent outline: the row's one way back (the trash's Restore), weightier than a ghost, short of the accent fill. */
  outline?: boolean;
  disabled?: boolean;
};

/** A destructive action as a quiet icon, confirmed inline in the row with its consequence spelled out (spec §10.2). */
export type Removal = {
  /** The icon's name and the confirm button's verb: "Remove example.com". */
  label: string;
  /** What happens, in plain words: "Agents can no longer fetch from it. The stored key is deleted." */
  consequence: string;
  run(): void;
  /** The inline question, where the label alone doesn't say it: "Remove Frank from DavTest?". */
  question?: string;
  /** The caller confirms it in a dialog of its own (one that asks for the password, say): the icon runs it at once. */
  dialog?: boolean;
};

export type Tone = "neutral" | "warn" | "danger" | "ok";

/** One thing of a list (UX package spec §10.1). */
export interface DataItem {
  id: string;
  /** Before the icon: What's on's box, time column and vault bar. */
  lead?: ReactNode;
  icon?: LucideIcon | { avatar: string };
  /** The thing's own name, never a path. */
  title: string;
  /** The title in mono: a domain, say. */
  mono?: boolean;
  /** The title as a link to the thing: it wraps by words rather than being cut, as a calendar entry's always did. */
  href?: { to: string; replace?: boolean; state?: unknown };
  /** Under the title, before the meta, wrapping where the meta is cut: the vaults an access opens, with its caveats. */
  detail?: ReactNode;
  /** The muted line under the title: path, dates, counts, who. It wraps rather than being cut, so a reason stays whole. */
  meta?: string;
  /** A link at the end of the meta line: "Fetch log". */
  link?: { label: string; to: string; ariaLabel?: string };
  /** A badge that is no status to filter by: "Bearer …1379". Under the text with the status, wrapping as it needs. */
  badge?: ReactNode;
  /** A control of the row's own at its end, before the primary action: a role select, an Ask button. */
  control?: ReactNode;
  /** Only where it says something (spec §0.13). */
  status?: { label: string; tone: Tone };
  primaryAction?: Action;
  /** Everything else, in the row's ⋯ (from the command registry, §9). */
  actions?: MenuItem[];
  removal?: Removal;
  tags?: string[];
  /** A section header: a vault's name, say. */
  group?: string;
  /** Into the collapsed history at the end (spec §0.11). */
  archived?: boolean;
  /** More to search; title, meta and tags always are. */
  searchText?: string;
  sortKeys?: Record<string, string | number>;
  /** The row's element id, where a link lands: a refusal's `#key-<id>`. */
  anchor?: string;
}

/** The status and tag chips chosen: a status at a time, tags combined with OR. */
export type Chosen = { status: string | null; tags: string[] };

/**
 * The items a search answers (spec §10.3, ranked as §9.4): a title that starts with the words, then one where a word
 * starts with them, then one holding them, then the items whose meta, tags or `searchText` hold them; each in its order.
 */
export function searchItems<T extends DataItem>(items: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  const rank = titleRank(q);
  return items
    .flatMap((item, i) => {
      const r = rank(item.title) ?? ([item.meta, ...(item.tags ?? []), item.searchText].some((t) => t?.toLowerCase().includes(q)) ? 3 : null);
      return r === null ? [] : [{ item, r, i }];
    })
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(({ item }) => item);
}

/** The chips to offer, with their counts among what the search leaves: none with 0 (spec §0.12). */
export function chipsOf(items: readonly DataItem[]): { statuses: [string, number][]; tags: [string, number][] } {
  const count = (keys: string[]) => {
    const counts = new Map<string, number>();
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
    return [...counts];
  };
  return {
    statuses: count(items.flatMap((i) => (i.status ? [i.status.label] : []))),
    tags: count(items.flatMap((i) => [...new Set(i.tags ?? [])])).sort(([a], [b]) => a.localeCompare(b)),
  };
}

export function filterItems<T extends DataItem>(items: readonly T[], { status, tags }: Chosen): T[] {
  return items.filter((i) => (status === null || i.status?.label === status) && (tags.length === 0 || tags.some((t) => i.tags?.includes(t))));
}

/** Needs doing: its primary action is the thing to do now, or its status warns. */
const actionable = (item: DataItem) => !!item.primaryAction?.now || item.status?.tone === "warn" || item.status?.tone === "danger";

/**
 * The items in their sections (by `group`, in the order the groups first come), what needs doing first within each
 * (spec §0.11), and the archived ones apart, for the history at the end.
 */
export function sectionsOf<T extends DataItem>(items: readonly T[]): { sections: { group: string | null; items: T[] }[]; archived: T[] } {
  const live = items.filter((i) => !i.archived);
  const groups = [...new Set(live.map((i) => i.group ?? null))];
  return {
    sections: groups.map((group) => {
      const of = live.filter((i) => (i.group ?? null) === group);
      return { group, items: [...of.filter(actionable), ...of.filter((i) => !actionable(i))] };
    }),
    archived: items.filter((i) => i.archived),
  };
}

/** A column's value to sort by: its sort key, else the title; equal values by title, whichever the direction. */
export function sortItems<T extends DataItem>(items: readonly T[], key: string, direction: "ascending" | "descending"): T[] {
  const value = (i: T) => i.sortKeys?.[key] ?? i.title;
  const sign = direction === "ascending" ? 1 : -1;
  return [...items].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    const by = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return sign * by || a.title.localeCompare(b.title);
  });
}
