// SPDX-License-Identifier: AGPL-3.0-or-later
// A new source's import filter (import filters spec §5.4): the values given in the dialog's fields, checked and typed
// for the source note's `filter_args:`.
import type { FilterParam } from "../../api/fetchSites";

/** A filter as the source note names it, and the arguments given for it. */
export type FilterChoice = { name: string; args: Record<string, string | number | boolean> };

/** Why the given values can't be written: a required parameter left empty, or a number that isn't one. */
export type ArgsProblem = { missing: string } | { notNumber: string };

/**
 * The arguments for `filter_args:` from the fields' text (`given`, by parameter name): only what was given (U4), a number
 * as a number, a checkbox as true or false, anything else as its text. The server binds them again on every run (U5).
 */
export function argsOf(params: readonly FilterParam[], given: Readonly<Record<string, string>>): { args: FilterChoice["args"] } | ArgsProblem {
  const args: FilterChoice["args"] = {};
  for (const p of params) {
    const value = (given[p.name] ?? "").trim();
    if (value === "") {
      if (p.required && p.default === null) return { missing: p.name };
      continue;
    }
    if (p.type === "number") {
      const n = Number(value);
      if (!Number.isFinite(n)) return { notNumber: p.name };
      args[p.name] = n;
    } else if (p.type === "checkbox") args[p.name] = value === "true";
    else args[p.name] = value;
  }
  return { args };
}
