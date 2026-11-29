// SPDX-License-Identifier: AGPL-3.0-or-later
// A base's views as the "Edit query" dialog edits them (spec 5.5, C2): the columns (`order`), the sort, the group
// (`groupBy: { property, direction }`, as Obsidian writes it, spec §0b) and the limit. Written key by key through the
// surgical YAML (C8): a key that didn't change keeps its bytes.
import { getIn, removeIn, setIn, type YamlValue } from "./baseYaml";

export type Direction = "ASC" | "DESC";
export type SortKey = { readonly property: string; readonly direction: Direction };
export type ViewDraft = {
  readonly name: string;
  readonly order: readonly string[];
  readonly sort: readonly SortKey[];
  readonly groupBy: SortKey | null;
  readonly limit: number | null;
};

const record = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const direction = (v: unknown): Direction => (typeof v === "string" && /^desc$/i.test(v) ? "DESC" : "ASC");

function keyOf(v: unknown): SortKey | null {
  const r = record(v);
  return r && typeof r.property === "string" ? { property: r.property, direction: direction(r.direction) } : null;
}

/** The base's views, in order. */
export function readViews(yaml: string): ViewDraft[] {
  const views = getIn(yaml, ["views"]);
  if (!Array.isArray(views)) return [];
  return views.map((raw, i) => {
    const v = record(raw) ?? {};
    const limit = typeof v.limit === "number" ? v.limit : typeof v.limit === "string" && /^\d+$/.test(v.limit) ? Number(v.limit) : null;
    return {
      name: typeof v.name === "string" ? v.name : `View ${i + 1}`,
      order: Array.isArray(v.order) ? v.order.filter((c): c is string => typeof c === "string") : [],
      sort: Array.isArray(v.sort) ? v.sort.map(keyOf).filter((k): k is SortKey => k !== null) : [],
      groupBy: keyOf(v.groupBy),
      limit,
    };
  });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const keyValue = (k: SortKey): YamlValue => ({ property: k.property, direction: k.direction });

/** The base with view `index` changed from `before` (as read) to `after`, only the keys that changed. */
export function writeView(yaml: string, index: number, before: ViewDraft, after: ViewDraft): string {
  let out = yaml;
  const at = (key: string) => ["views", index, key];
  const put = (key: string, value: YamlValue | null) => (out = value === null ? removeIn(out, at(key)) : setIn(out, at(key), value));
  if (!same(before.order, after.order)) put("order", after.order.length === 0 ? null : [...after.order]);
  if (!same(before.sort, after.sort)) put("sort", after.sort.length === 0 ? null : after.sort.map(keyValue));
  if (!same(before.groupBy, after.groupBy)) put("groupBy", after.groupBy === null ? null : keyValue(after.groupBy));
  if (before.limit !== after.limit) put("limit", after.limit);
  return out;
}
