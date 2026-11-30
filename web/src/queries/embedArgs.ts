// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import type { Value } from "eidolon-core/query/value";
import { defaultTexts, texts } from "./params";
import { engineCheck, type CheckArgument } from "./useQueryArgs";

/** One parameter on an embed's argument line (E2): its value and where it came from. */
export interface EmbedArg {
  name: string;
  /** The value as shown; "" for a property that is there but empty. */
  value: string;
  source: "this note" | "default";
}

/** Why an embed doesn't run (E3, E4), and the way out it offers. */
export type EmbedProblem =
  | { kind: "missing"; param: string }
  | { kind: "empty"; param: string }
  | { kind: "wrong"; param: string; value: string; allowed: readonly string[]; type: QueryParam["type"] };

/**
 * An embed's arguments (5.3): a query's parameters are bound by name from the embedding note's own properties, as
 * Obsidian's `this` does, so a note's unrelated property of the same name becomes an argument too (E4). Parameters
 * without a value and without a default are left out of the line; the first required one missing, or the first wrong
 * value, is the problem the card shows instead of the block.
 */
export function embedArgs(params: readonly QueryParam[], own: ReadonlyMap<string, Value>, check: CheckArgument = engineCheck) {
  const line: EmbedArg[] = [];
  const args: Record<string, string[]> = {};
  let problem: EmbedProblem | null = null;
  for (const p of params) {
    const value = own.get(p.name);
    if (value !== undefined) {
      const given = texts(value);
      line.push({ name: p.name, value: given.join(", "), source: "this note" });
      if (given.length === 0) {
        if (p.required && p.default === null) problem ??= { kind: "empty", param: p.name };
        continue;
      }
      if (check(p, given) !== null) problem ??= { kind: "wrong", param: p.name, value: given.join(", "), allowed: p.options, type: p.type };
      args[p.name] = given;
      continue;
    }
    const fallback = defaultTexts(p);
    if (fallback !== null) line.push({ name: p.name, value: fallback.join(", "), source: "default" });
    else if (p.required) problem ??= { kind: "missing", param: p.name };
  }
  return { line, args, problem };
}
