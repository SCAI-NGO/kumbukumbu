// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import type { Value } from "eidolon-core/query/value";

/** Keys of the address that belong to the app, not to a query: the split view's right pane. */
const APP_KEYS = new Set(["beside"]);

/** The widget a parameter gets (G6). */
export type Widget = "number" | "segmented" | "select" | "switch" | "date" | "datetime" | "chips" | "chip-choice" | "text";

/** Options this short, and this few, fit a segmented control (G6). */
const SEGMENT_MAX = 4;
const SEGMENT_CHARS = 12;

export function widgetOf(param: QueryParam): Widget {
  const { type, options } = param;
  if (type === "multitext") return options.length > 0 ? "chip-choice" : "chips";
  if (options.length > 0) return options.length <= SEGMENT_MAX && options.every((o) => o.length <= SEGMENT_CHARS) ? "segmented" : "select";
  switch (type) {
    case "number":
      return "number";
    case "checkbox":
      return "switch";
    case "date":
      return "date";
    case "datetime":
      return "datetime";
    default:
      return "text";
  }
}

/** A default as the texts a call would give for it, so the form shows it; null without one. */
export function defaultTexts(param: QueryParam): string[] | null {
  const d = param.default;
  return d === null ? null : texts(d);
}

/** A value as the texts a call would give for it. */
export function texts(v: Value): string[] {
  switch (v.kind) {
    case "null":
      return [];
    case "text":
      return [v.text];
    case "number":
      return [String(v.number)];
    case "boolean":
      return [String(v.boolean)];
    case "date":
      return [v.hasTime ? v.moment.slice(0, 16) : v.moment.slice(0, 10)];
    case "list":
      return v.items.flatMap(texts);
    default:
      return [];
  }
}

/**
 * A parameter's values in a map of arguments. Parameters are named by the note, so a name may be one of
 * `Object.prototype`'s (`constructor`, `__proto__`): only the map's own entries count.
 */
export const argOf = (args: Readonly<Record<string, string[]>>, name: string): string[] => (Object.hasOwn(args, name) ? args[name]! : []);

/** A map of arguments without a prototype, so that any parameter name is a plain key. */
export const noArgs = (): Record<string, string[]> => Object.create(null) as Record<string, string[]>;

/** The arguments of an address (G5): each parameter's values, and what the link gave that the query doesn't take. */
export function argsOfSearch(params: readonly QueryParam[], search: URLSearchParams): { args: Record<string, string[]>; ignored: string[] } {
  const names = new Set(params.map((p) => p.name));
  const args = noArgs();
  const ignored: string[] = [];
  for (const [key, value] of search) {
    if (names.has(key)) args[key] = [...argOf(args, key), value];
    else if (!APP_KEYS.has(key)) ignored.push(`${key}=${value}`);
  }
  return { args, ignored };
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The address with the form's values: the app's own keys kept, a value left out where it is empty or the default
 * (G5: defaults aren't written into it), and what the link gave that the query doesn't take dropped.
 */
export function searchOfArgs(params: readonly QueryParam[], args: Record<string, string[]>, before: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams();
  for (const [key, value] of before) if (APP_KEYS.has(key)) next.append(key, value);
  for (const p of params) {
    const given = argOf(args, p.name).filter((v) => v !== "");
    const fallback = defaultTexts(p);
    if (given.length === 0 || (fallback !== null && same(given, fallback))) continue;
    for (const v of given) next.append(p.name, v);
  }
  return next;
}

/** What a call sends: the given values only; the engine applies the defaults. */
export const callArgs = (args: Record<string, string[]>): Record<string, string | string[]> =>
  Object.fromEntries(Object.entries(args).flatMap(([k, v]) => {
    const given = v.filter((x) => x !== "");
    return given.length === 0 ? [] : [[k, given.length === 1 ? given[0] : given]];
  }));

/** The first required parameter without a value or default: the block asks for it instead of running (G4). */
export const missingParam = (params: readonly QueryParam[], args: Record<string, string[]>): string | null =>
  params.find((p) => p.required && p.default === null && argOf(args, p.name).every((v) => v === ""))?.name ?? null;
