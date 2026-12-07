// SPDX-License-Identifier: AGPL-3.0-or-later
import type { FavouriteInput } from "../api/favourites";
import { crumbOf, inVault, noteUrl, titleOf, vaultOf } from "../api/paths";
import type { MenuItem } from "../components/Menu";
import { i18n } from "../i18n/i18n";
import type { Row } from "./rows";

/** Where the palette stands (UX package spec §9.2): the top, a vault, the open note (below its vault), or Settings. */
export type Level = { kind: "top" } | { kind: "vault"; vault: string } | { kind: "note"; path: string } | { kind: "settings" };

export type Section = { heading: string; rows: Row[] };

/** The levels from the top down to `level`, as the breadcrumb shows them: Kumbu² › Work › Plan. */
export function stackOf(level: Level): Level[] {
  if (level.kind === "top") return [level];
  if (level.kind === "note") return [{ kind: "top" }, { kind: "vault", vault: vaultOf(level.path) }, level];
  return [{ kind: "top" }, level];
}

export const crumbLabel = (level: Level) =>
  level.kind === "top" ? "Kumbu²" : level.kind === "vault" ? level.vault : level.kind === "note" ? titleOf(level.path) : i18n.t("palette.place.settings");

export const sameLevel = (a: Level, b: Level) => JSON.stringify(a) === JSON.stringify(b);

/** A note as a row: it opens; the open note's also opens its level. */
export function noteRow(path: string, key: string, drill: boolean): Row {
  const favourite: FavouriteInput = { kind: "note", vault: vaultOf(path), path: inVault(path) };
  return { key, group: "Notes", name: titleOf(path), place: crumbOf(path), favourite, run: { to: noteUrl(path) }, ...(drill ? { drill: { kind: "note", path } } : {}) };
}

const action = (key: string, group: Row["group"], item: MenuItem, place: string, name = item.label): Row => ({
  key,
  group,
  name,
  place,
  run: { action: item.onSelect },
  ...(item.danger ? { danger: true } : {}),
  ...(item.disabled ? { disabled: true } : {}),
});

/** The blocks of the note level (spec §9.2): the note menu's, its history entries apart from the rest of View. */
const noteHeading = (item: MenuItem): NoteHeading =>
  item.id === "note.history" || item.id === "note.blame"
    ? "history"
    : ({ open: "view", copy: "copy", organise: "organise", publish: "publish", danger: "danger" } as Record<string, NoteHeading>)[item.group ?? ""] ?? "organise";

const noteHeadings = ["view", "history", "copy", "organise", "publish", "danger"] as const;
type NoteHeading = (typeof noteHeadings)[number];

/** The open note's menu as the note level, with the editor's extras (Split view, Insert template) under View. */
export function noteSections(path: string, items: MenuItem[], extras: Row[]): Section[] {
  const title = titleOf(path);
  const rows = items.map((item) => ({ heading: noteHeading(item), row: action(`note-action:${item.label}`, "Note", item, title) }));
  return noteHeadings.map((heading) => ({
    heading: i18n.t(`palette.heading.${heading}`),
    rows: [...rows.filter((r) => r.heading === heading).map((r) => r.row), ...(heading === "view" ? extras : [])],
  }));
}

/** Which block of the vault level (spec §9.2) a vault menu entry goes to. */
const vaultHeading = (item: MenuItem) =>
  item.danger ? "danger" : item.id === "vault.trash" ? "open" : "manage";

/**
 * A vault's level: Open (its views, as `views` gives them, its History hub among them, then its trash), the
 * notes of it opened lately, Manage and Danger. The vault menu's Gallery is the views' own, so it is there once.
 */
export function vaultSections(vault: string, views: Row[], items: MenuItem[], recent: Row[]): Section[] {
  const rows = items.filter((i) => i.id !== "vault.gallery").map((item) => ({ heading: vaultHeading(item), row: vaultAction(vault, item) }));
  const of = (heading: string) => rows.filter((r) => r.heading === heading).map((r) => r.row);
  return [
    { heading: i18n.t("palette.heading.open"), rows: [...views, ...of("open")] },
    { heading: i18n.t("palette.heading.notesIn", { vault }), rows: recent },
    { heading: i18n.t("palette.heading.manage"), rows: of("manage") },
    { heading: i18n.t("palette.heading.danger"), rows: of("danger") },
  ];
}

/** A vault menu entry as a row, with its vault in its name where the name is a phrase (spec §9.4: "Share Work…"). */
export function vaultAction(vault: string, item: MenuItem): Row {
  const name = item.id === "vault.share" ? i18n.t("palette.shareVault", { vault }) : item.label;
  return action(`vault-action:${vault}:${item.id ?? item.label}`, "Vault", item, vault, name);
}

/** A settings page as a row of the Settings level: named with its section (spec §9.4: "Access › API keys"). */
export function settingsRow(row: Row): Row {
  const section = row.place.split(" / ").slice(1).join(" › ");
  return { ...row, name: section ? `${section} › ${row.name}` : row.name, place: i18n.t("palette.place.settings") };
}

export const isSettings = (row: Row) => {
  const settings = i18n.t("palette.place.settings");
  return row.place === settings || row.place.startsWith(`${settings} / `);
};

/**
 * How well a row's name answers the query (spec §9.4, titles, not paths): 0 when it starts with it, 1 when a word of it
 * does, 2 when it holds it elsewhere, null when it doesn't; the place is shown, not searched. Ignores case.
 */
export function titleRank(query: string): (name: string) => 0 | 1 | 2 | null {
  const q = query.trim().toLowerCase();
  const wordStart = new RegExp(`[^\\p{L}\\p{N}]${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u");
  return (name) => {
    const lower = name.toLowerCase();
    if (lower.startsWith(q)) return 0;
    if (wordStart.test(lower)) return 1;
    return lower.includes(q) ? 2 : null;
  };
}

/** The rows that answer the query, best first, then by name. */
export function findRows(rows: Row[], query: string): Row[] {
  const rank = titleRank(query);
  return rows
    .flatMap((row) => {
      const r = rank(row.name);
      return r === null ? [] : [{ row, r }];
    })
    .sort((a, b) => a.r - b.r || a.row.name.localeCompare(b.row.name))
    .map(({ row }) => row);
}
