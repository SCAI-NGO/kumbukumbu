// SPDX-License-Identifier: AGPL-3.0-or-later
// What the "Edit query" dialog writes (spec 5.5): its sentences' filters into the base block, and the parameters its
// asked values need into the frontmatter (C4), surgically (C8). Always from the note as opened, so a parameter the
// dialog created and no condition asks for any more simply isn't written.
import type { PropertyType } from "eidolon-core/query/propertyTypes";
import { editBaseBlock, editFrontmatter, frontmatterOf, getIn, setIn, type YamlValue } from "./baseYaml";
import { writeView, type ViewDraft } from "./views";
import { NO_OPERAND, writeFilters, type Condition, type FilterItem, type Filters, type Op } from "./filters";

/** The operators a property's type offers (C3); an undeclared one as a text. */
export function opsFor(type: PropertyType | null): Op[] {
  switch (type) {
    case "date":
    case "datetime":
      return ["is in month", "is before", "is after", "is empty"];
    case "multitext":
      return ["contains", "is empty"];
    case "checkbox":
      return ["is checked", "is not checked"];
    default:
      return ["is", "is not", "is empty"];
  }
}

/** Whether a row is ready to be written: a condition has its value, unless its operator needs none. */
export const isComplete = (item: FilterItem) => item.kind !== "condition" || item.operand !== null || NO_OPERAND.includes(item.op);

/** The parameters the conditions ask for, in order. */
export const askedParams = (items: readonly FilterItem[]): string[] =>
  items.flatMap((i) => (i.kind === "condition" && i.operand !== null && "ask" in i.operand ? [i.operand.ask] : []));

/** A new parameter's schema, from what asks for it: a month is 1 to 12, a date a date, a number a number. */
function paramSpec(c: Condition, type: PropertyType | null): { [key: string]: YamlValue } {
  if (c.op === "is in month") return { type: "number", min: 1, max: 12 };
  if (c.op === "is before" || c.op === "is after") return { type: type === "datetime" ? "datetime" : "date" };
  if (c.op === "contains") return { type: "text" };
  return { type: type === "number" ? "number" : "text" };
}

/**
 * The note with the base block at `block` changed: its filters from `before` (as read) to `after`, and views, each
 * where given; and the parameters the filters ask for that the note doesn't have created, with `type: query` (C4).
 * Rows still missing a value are left out. Throws `BaseYamlError` where the YAML can't be written surgically.
 */
export function saveDraft(
  content: string,
  block: number,
  change: { filters?: { before: Filters; after: Filters }; views?: ReadonlyArray<{ index: number; before: ViewDraft; after: ViewDraft }> },
  typeOf: (property: string) => PropertyType | null,
): string {
  const { filters, views = [] } = change;
  const complete: Filters | null = filters ? { ...filters.after, items: filters.after.items.filter(isComplete) } : null;
  let out = editBaseBlock(content, block, (yaml) => {
    const filtered = filters && complete ? writeFilters(yaml, filters.before, complete) : yaml;
    return views.reduce((y, v) => writeView(y, v.index, v.before, v.after), filtered);
  });

  const declared = getIn(frontmatterOf(content), ["params"]);
  const has = (name: string) => declared !== null && typeof declared === "object" && Object.hasOwn(declared, name);
  const missing = (complete?.items ?? []).filter((i): i is Condition => i.kind === "condition" && i.operand !== null && "ask" in i.operand && !has(i.operand.ask));
  if (missing.length === 0) return out;
  out = editFrontmatter(out, (yaml) => {
    let next = yaml;
    for (const c of missing) next = setIn(next, ["params", (c.operand as { ask: string }).ask], paramSpec(c, typeOf(c.property)));
    return getIn(next, ["type"]) === "query" ? next : setIn(next, ["type"], "query");
  });
  return out;
}
