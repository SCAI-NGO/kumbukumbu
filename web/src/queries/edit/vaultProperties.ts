// SPDX-License-Identifier: AGPL-3.0-or-later
// A vault's properties and the types it reads them as (spec 5.8): what the properties box's type menu and the
// Settings › Vault › Properties overview show, and the sentences they say it in. The data is the server's reading of
// `query properties` (GET /api/vaults/{vault}/properties, Track B); until that endpoint lands the port below gives
// nothing, and the box looks as it always has.
import { createContext, useContext } from "react";
import { foldCase } from "eidolon-core/links/text";
import { Properties } from "eidolon-core/query/properties";
import type { PropertyType } from "eidolon-core/query/propertyTypes";
import type { Value } from "eidolon-core/query/value";
import { formatLocale, i18n } from "../../i18n/i18n";

/** A type as the UI offers it: Obsidian's types, and semantic text (a text Kumbu² also embeds, ADR 0054). */
export type UiType = PropertyType | "semantic";

/** The kinds of value found as written (`query properties`): "date ×30", "text ×1". */
export type ValueKind = "text" | "number" | "checkbox" | "date" | "list" | "object";

/** One property of a vault, as the server reads it over every note that has it. */
export type VaultProperty = {
  readonly name: string;
  /** The type `.obsidian/types.json` declares; null when it declares none. */
  readonly declared: PropertyType | null;
  /** For a semantic property, how many of its values are embedded. */
  readonly semantic: { readonly embedded: number; readonly total: number } | null;
  readonly notes: number;
  readonly kinds: Readonly<Partial<Record<ValueKind, number>>>;
  /** For each type, the values that wouldn't convert to it, by the engine's rule: how many, and the first notes. */
  readonly misfits: Readonly<Partial<Record<PropertyType, { readonly count: number; readonly notes: ReadonlyArray<{ readonly path: string; readonly value: string }> }>>>;
  /** For an undeclared one, the type its values look like, if one fits them all. */
  readonly guess: PropertyType | null;
};

/** Where the box and the overview get the properties from, and change a type through. */
export type VaultPropertiesPort = {
  /** A hook: the vault's properties by name, or null while unknown or unavailable; and why this reader may not change
   * types, or null when they may. */
  use(vault: string): { properties: ReadonlyMap<string, VaultProperty> | null; refusal: string | null };
  setType(vault: string, name: string, type: UiType): Promise<void>;
};

const NONE: VaultPropertiesPort = {
  use: () => ({ properties: null, refusal: i18n.t("queries.properties.unavailable") }),
  setType: () => Promise.reject(new Error(i18n.t("queries.properties.unavailable"))),
};

export const VaultPropertiesContext = createContext<VaultPropertiesPort>(NONE);
export const useVaultPropertiesPort = () => useContext(VaultPropertiesContext);

/** The menu's types, in its order; each one's label is `queries.types.label.<type>`. */
export const UI_TYPES: ReadonlyArray<{ type: UiType }> = [
  { type: "text" },
  { type: "semantic" },
  { type: "multitext" },
  { type: "number" },
  { type: "checkbox" },
  { type: "date" },
  { type: "datetime" },
];

/** Lists in every vault, whatever is declared: their type isn't the reader's to set. */
export const isBuiltIn = (name: string) => ["TAGS", "ALIASES", "CSSCLASSES"].includes(foldCase(name));

/** The type a property is read as in the UI's terms; null when none is declared. */
export const uiTypeOf = (p: VaultProperty): UiType | null => (p.semantic !== null ? "semantic" : p.declared);

// The sentences below are in the interface's language: they are called while rendering.

/** The type's name in a sentence: "a date", "semantic text". */
export const withArticle = (type: UiType) => i18n.t(`queries.types.withArticle.${type}`);
/** The type's bare name: "number" in "Set as number". */
export const typeName = (type: UiType) => i18n.t(`queries.types.name.${type}`);

const number = (n: number) => n.toLocaleString(formatLocale());
const notes = (n: number) => i18n.t("queries.properties.notes", { count: n, n: number(n) });
const misfitCount = (p: VaultProperty, type: UiType) => (type === "semantic" ? (p.misfits.text?.count ?? 0) : (p.misfits[type]?.count ?? 0));

export function scopeLine(p: VaultProperty): string {
  if (uiTypeOf(p) === null) return i18n.t("queries.properties.notSet");
  return p.notes === 1 ? i18n.t("queries.properties.appliesToOne", { name: p.name }) : i18n.t("queries.properties.appliesToAll", { notes: notes(p.notes), name: p.name });
}

export function usageLine(p: VaultProperty): string {
  const type = uiTypeOf(p);
  if (type === null) return notes(p.notes);
  const m = misfitCount(p, type);
  return i18n.t("queries.properties.usage", { notes: notes(p.notes), fit: m === 0 ? i18n.t("queries.properties.allFit") : i18n.t("queries.properties.misfits", { count: m, n: number(m) }) });
}

export function confirmQuestion(p: VaultProperty, to: UiType): string {
  return p.notes === 1
    ? i18n.t("queries.properties.confirmOne", { name: p.name, type: withArticle(to) })
    : i18n.t("queries.properties.confirmAll", { name: p.name, type: withArticle(to), notes: notes(p.notes) });
}

export function confirmAnswer(p: VaultProperty, to: UiType): string {
  const m = misfitCount(p, to);
  const n = { count: m, n: number(m) };
  if (to === "semantic") return i18n.t("queries.properties.semanticAnswer", { fit: m === 0 ? i18n.t("queries.properties.allValuesFit") : i18n.t("queries.properties.wontFit", n) });
  return i18n.t("queries.properties.answer", { fit: m === 0 ? i18n.t("queries.properties.allOfThemFit") : i18n.t("queries.properties.wontFitMarked", n) });
}

/** How far the server has come in embedding a semantic property's values. */
export function semanticLine(p: VaultProperty): string | null {
  if (p.semantic === null) return null;
  const { embedded, total } = p.semantic;
  return embedded === 0 && total > 0 ? i18n.t("queries.properties.learning", { total: number(total) }) : i18n.t("queries.properties.inSearch", { embedded: number(embedded), total: number(total) });
}

export const changedLine = (name: string, to: UiType) => i18n.t("queries.properties.changed", { name, type: withArticle(to) });

/** The vault's declarations, as the engine takes them. */
export function declaredTypes(properties: ReadonlyMap<string, VaultProperty>): ReadonlyMap<string, PropertyType> {
  const map = new Map<string, PropertyType>();
  for (const p of properties.values()) if (p.declared !== null) map.set(foldCase(p.name), p.declared);
  return map;
}

/** A value of the note that doesn't fit its declared type, and the text it could be written as instead. */
export type Misfit = { readonly type: PropertyType; readonly fix: string | number | boolean | null };

const fits = (type: PropertyType, value: Value) =>
  value.kind === "null" ||
  (type === "number" ? value.kind === "number" : type === "checkbox" ? value.kind === "boolean" : type === "date" || type === "datetime" ? value.kind === "date" : true);

/**
 * The note's values that don't fit their declared type (T4), by the engine's own reading, each with a fix only where
 * one is unambiguous: the text reads as the type the way a parameter of it would (a number like 1e3), so the fix
 * writes what it already means; never a guess ("next spring" has none).
 */
export function misfitsOf(frontmatter: string, types: ReadonlyMap<string, PropertyType>): ReadonlyMap<string, Misfit> {
  const content = `---\n${frontmatter}\n---\n`;
  const typed = Properties.read(content, types).values;
  const written = Properties.asWritten(content).values;
  const out = new Map<string, Misfit>();
  for (const [name, value] of typed) {
    const type = types.get(foldCase(name));
    if (type === undefined || fits(type, value)) continue;
    const raw = written.get(name);
    const read = raw?.kind === "text" ? Properties.typed(raw.text, type) : null;
    let fix: string | number | boolean | null = null;
    if (read?.kind === "number" && Number.isFinite(read.number)) fix = read.number;
    else if (read?.kind === "boolean") fix = read.boolean;
    else if (read?.kind === "date") fix = read.hasTime ? read.moment : read.moment.slice(0, 10);
    out.set(name, { type, fix });
  }
  return out;
}
