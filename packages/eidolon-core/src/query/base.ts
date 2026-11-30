// SPDX-License-Identifier: LGPL-3.0-or-later
// A base in Obsidian's format (a .base file, or a ```base block of a query note): filters, formulas and views with their
// columns, sort and limit (Kumbu.Core Queries/Base). A view without a name or a filter group that isn't one makes the whole
// base an error (as in Obsidian); any other fault is found when a view runs, so one broken view or formula doesn't take
// the others down. The cases are in tests/query-conformance/bases.
import { Evaluator, ofNumbers, order as ordered, truthy, uniqueKey, type Scope } from "./evaluator";
import { QueryError, inExpression, type QueryWarning } from "./errors";
import type { Expr } from "./expr";
import { ExpressionParser } from "./parser";
import { QueryNote } from "./note";
import { listValue, NULL, numberValue, textValue, type Value } from "./value";
import { QueryVault } from "./vault";
import { child, readYaml, YamlProblem, type YamlNode } from "./yamlTree";

type YamlMap = Extract<YamlNode, { kind: "map" }>;

/** One row of a result: the note and its cells, in the order of `QueryResult.columns`. */
export type QueryRow = { readonly note: QueryNote; readonly cells: readonly Value[] };

/** A sort a screen asks for (queries UI plan §1): one column of the view as written in `order`, in place of the view's
 * own `sort` for one run. */
export interface RunSort { readonly column: string; readonly direction: "ASC" | "DESC" }

/** One summary of a view: the column as written in `order`, the summary's name as the view names it, what it gives, and
 * how many of the column's values it leaves out (neither empty nor of the kind it takes, as a text is to Sum). */
export type QuerySummary = { readonly column: string; readonly fn: string; readonly value: Value; readonly skipped: number };

/** One group of a view with `groupBy`: the property as written, the value its rows share, how many rows it holds, and the
 * view's summaries over the group's rows. */
export type QueryGroup = { readonly property: string; readonly value: Value; readonly count: number; readonly summaries: readonly QuerySummary[] };

/** What a view of a base gives: its name, its columns as written in `order`, its rows (by group, then by sort), how many
 * rows the filters let through before any cut (`total`), the view's own `limit` (null without one), its groups in order
 * (null without `groupBy`; their counts add up to the rows), its summaries, and what its expressions name that doesn't
 * exist. A summary takes the rows the view's `limit` keeps, never fewer for a screen's `rows`, so it doesn't change with
 * how much of the view a screen shows. */
export type QueryResult = {
  readonly view: string;
  readonly columns: readonly string[];
  readonly rows: readonly QueryRow[];
  readonly total: number;
  readonly limit: number | null;
  readonly groups: readonly QueryGroup[] | null;
  readonly summaries: readonly QuerySummary[];
  readonly warnings: readonly QueryWarning[];
};

// A name is a text, as YAML reads it: one that is quoted, or plain and neither null, a boolean nor a number.
const NOT_TEXT = /^(~|null|Null|NULL|true|True|TRUE|false|False|FALSE|[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?|0x[0-9a-fA-F]+|0o[0-7]+|[-+]?\.(inf|Inf|INF)|\.(nan|NaN|NAN))$/;

const invalid = (message: string) => new QueryError("base", message, 0);

const scalarOf = (map: YamlMap, key: string): string | null => {
  const node = child(map, key);
  return node?.kind === "scalar" ? node.value : null;
};

const textOf = (node: YamlNode): string => {
  if (node.kind !== "scalar") throw invalid("Expected a text, found a list or a map.");
  return node.value;
};

// int.TryParse as .NET reads it: optional white space and sign around ASCII digits, within 32 bits.
function wholeNumber(text: string): number | null {
  if (!/^[\t-\r ]*[+-]?[0-9]+[\t-\r ]*$/.test(text)) return null;
  const n = Number(text.replace(/[\t-\r ]/g, ""));
  return n >= -2147483648 && n <= 2147483647 ? n : null;
}

// The keys a view may have in Obsidian 1.15.1: those of every view, then the options of Table (rowHeight), Cards, List
// and Kanban (spec §0b item 6). Kumbu² shows a table only, so a table's own option is ignored without a word, and another
// type's options go with that type's view-type warning.
const VIEW_KEYS = new Set([
  "type", "name", "filters", "order", "sort", "limit", "groupBy", "summaries", "columnSize",
  "rowHeight",
  "cardSize", "image", "imageFit", "imageAspectRatio",
  "markers", "indentProperties", "separator",
  "columnWidth",
]);

const LATER: ReadonlyMap<string, string> = new Map([
  ["cards", "Cards view arrives in Kumbu² 1.0; shown as a table until then."],
  ["list", "List view arrives in a later Kumbu²; shown as a table until then."],
  ["kanban", "Kanban view arrives in a later Kumbu²; shown as a table until then."],
]);

// What Kumbu² leaves out of a view it shows as a table: its type, if not a table, and the keys no view type has.
function viewWarnings(view: YamlMap): QueryWarning[] {
  const warnings: QueryWarning[] = [];
  const type = scalarOf(view, "type");
  if (type !== null && type !== "table")
    warnings.push({ code: "view-type", message: LATER.get(type) ?? `Kumbu² has no '${type}' view; shown as a table.`, expression: type, position: 0 });
  for (const [key] of view.entries) {
    const name = key.kind === "scalar" ? key.value : "";
    if (!VIEW_KEYS.has(name)) warnings.push({ code: "view-option", message: `Kumbu² knows no view option '${name}'; it is ignored.`, expression: name, position: 0 });
  }
  return warnings;
}

// Obsidian 1.15.1's summaries, each over a column's values: what it takes of them, and what it gives. The numeric ones
// take the numbers (Average divides by them, ADR 0041), Checked and Unchecked the checkboxes, the others every value.
// Their work is the cells', which the evaluator charges as it works them out (ADR 0040); a pass over them adds no more
// than a cell costs. A base's own summaries go through the evaluator, which charges theirs.
const hundredths = (v: Value): Value => (v.kind === "number" ? numberValue(Math.floor(v.number * 100 + 0.5) / 100) : v);
const numbersOf = (values: readonly Value[]) => values.flatMap((v) => (v.kind === "number" && !Number.isNaN(v.number) ? [v.number] : []));
const isNumber = (v: Value) => v.kind === "number" && !Number.isNaN(v.number);
const isBoolean = (v: Value) => v.kind === "boolean";
const any = () => true;
const BUILT_INS: ReadonlyMap<string, { takes: (v: Value) => boolean; gives: (values: readonly Value[]) => Value }> = new Map([
  ["Average", { takes: isNumber, gives: (v) => hundredths(ofNumbers("mean", numbersOf(v))) }],
  ["Empty", { takes: any, gives: (v) => numberValue(v.filter((x) => x.kind === "null").length) }],
  ["Filled", { takes: any, gives: (v) => numberValue(v.filter((x) => x.kind !== "null").length) }],
  ["Max", { takes: isNumber, gives: (v) => ofNumbers("max", numbersOf(v)) }],
  ["Median", { takes: isNumber, gives: (v) => ofNumbers("median", numbersOf(v)) }],
  ["Min", { takes: isNumber, gives: (v) => ofNumbers("min", numbersOf(v)) }],
  ["Range", { takes: isNumber, gives: (v) => (numbersOf(v).length === 0 ? NULL : numberValue(Math.max(...numbersOf(v)) - Math.min(...numbersOf(v)))) }],
  ["Stddev", { takes: isNumber, gives: (v) => hundredths(ofNumbers("stddev", numbersOf(v))) }],
  ["Sum", { takes: isNumber, gives: (v) => hundredths(ofNumbers("sum", numbersOf(v))) }],
  ["Unique", { takes: any, gives: (v) => numberValue(new Set(v.map(uniqueKey)).size) }],
  ["Checked", { takes: isBoolean, gives: (v) => numberValue(v.filter((x) => x.kind === "boolean" && x.boolean).length) }],
  ["Unchecked", { takes: isBoolean, gives: (v) => numberValue(v.filter((x) => x.kind === "boolean" && !x.boolean).length) }],
]);

export class Base {
  private constructor(
    private readonly filters: YamlNode | undefined,
    private readonly formulas: ReadonlyMap<string, string>,
    private readonly views: readonly YamlMap[],
    private readonly summaries: ReadonlyMap<string, string>,
  ) {}

  get viewNames(): string[] {
    return this.views.map((v) => scalarOf(v, "name")!);
  }

  /** Reads a base; throws `QueryError` (code `base`) when it isn't one. */
  static parse(yaml: string): Base {
    let root: YamlNode | null;
    try {
      root = readYaml(yaml);
    } catch (e) {
      if (!(e instanceof YamlProblem)) throw e;
      throw invalid(e.tooLarge ? "The base is too large or nested too deeply." : `The base isn't valid YAML: ${e.message}`);
    }

    if (root === null) return new Base(undefined, new Map(), [], new Map());
    if (root.kind !== "map") throw invalid("The base is not a map of keys and values.");

    const formulaNode = child(root, "formulas");
    if (formulaNode !== undefined && formulaNode.kind !== "map") throw invalid("formulas is not a map of names and expressions.");
    const formulas = new Map((formulaNode?.entries ?? []).map(([k, v]) => [textOf(k), textOf(v)] as const));
    // A base's own summaries, beside formulas: a name and a formula over values, which a view names as it does a built-in.
    const summaryNode = child(root, "summaries");
    if (summaryNode !== undefined && summaryNode.kind !== "map") throw invalid("summaries is not a map of names and expressions.");
    const summaries = new Map((summaryNode?.entries ?? []).map(([k, v]) => [textOf(k), textOf(v)] as const));

    const viewsNode = child(root, "views");
    if (viewsNode !== undefined && !(viewsNode.kind === "seq" && viewsNode.items.every((v) => v.kind === "map")))
      throw invalid("views is not a list of views.");
    const views = (viewsNode?.items ?? []) as YamlMap[];
    views.forEach((v, i) => {
      const name = child(v, "name");
      if (name?.kind !== "scalar" || name.value === "" || (name.plain === true && NOT_TEXT.test(name.value))) throw invalid(`Missing or invalid "name" in view ${i + 1}`);
    });

    const all = child(root, "filters");
    if (all !== undefined) checkGroups(all, 0);
    for (const view of views) {
      const own = child(view, "filters");
      if (own !== undefined) checkGroups(own, 0);
    }

    return new Base(all, formulas, views, summaries);
  }

  /** Runs a view (by name; the first when null) over the notes; `now` is "yyyy-MM-ddTHH:mm:ss". `rows`, when given,
   * replaces the view's `limit` for this run: how many rows a screen wants worked out (queries UI plan §1); `sort`
   * replaces the view's `sort`, and is the call error `unknown-column` for a column the view doesn't show. */
  run(viewName: string | null, notes: Iterable<QueryNote>, self: QueryNote | null, now: string, rows?: number, sort?: RunSort): QueryResult {
    const names = this.viewNames;
    const index = viewName === null ? 0 : names.indexOf(viewName);
    if (index < 0) throw new QueryError("unknown-view", `The base has no view '${viewName}'.`, 0);
    const view = this.views[index] ?? null;
    const name = view === null ? "Table" : names[index]!;

    const evaluator = new Evaluator(this.formulas);
    const filter: Array<(scope: Scope) => boolean | null> = [];
    if (this.filters !== undefined) filter.push(compileFilter(this.filters, evaluator, 0));
    const own = view === null ? undefined : child(view, "filters");
    if (own !== undefined) filter.push(compileFilter(own, evaluator, 0));

    const orderNode = view === null ? undefined : child(view, "order");
    const columns = orderNode?.kind === "seq" ? orderNode.items.map(textOf) : ["file.name"];
    const cells = columns.map((c) => column(c, evaluator));
    const sortNode = view === null ? undefined : child(view, "sort");
    const sortWarnings: QueryWarning[] = [];
    // A key without a direction sorts ascending, and the direction ignores case; Obsidian sorts nothing for either (finding 20).
    // A direction that is neither warns, and the key sorts ascending. Case is ASCII's only, in both engines: "deſc" is neither
    // (toUpperCase() and a u flag would fold ſ to S).
    const written = sortNode?.kind === "seq"
      ? sortNode.items
        .map((k) => {
          const property = k.kind === "map" ? scalarOf(k, "property") : null;
          if (k.kind !== "map" || property === null) throw invalid("A sort key needs a property.");
          return { property, direction: scalarOf(k, "direction") };
        })
        .map((k) => {
          const descending = k.direction !== null && /^desc$/i.test(k.direction);
          if (k.direction !== null && !descending && !/^asc$/i.test(k.direction)) sortWarnings.push({ code: "sort-direction", message: `sort direction "${k.direction}" is neither ASC nor DESC; sorting ascending`, expression: k.property, position: 0 });
          return { expr: column(k.property, evaluator), descending };
        })
      : [];
    // The screen sorts the rows the engine has, not the ones it sent: a run cut at 50 of 240 would sort the wrong 50.
    if (sort !== undefined && !columns.includes(sort.column))
      throw new QueryError("unknown-column", `The view shows no column '${sort.column}'.`, 0);
    if (sort !== undefined && sort.direction !== "ASC" && sort.direction !== "DESC") throw new RangeError("The sort direction is neither ASC nor DESC.");
    // groupBy: one property, its groups by value. A direction is read as a sort key's is.
    const groupNode = view === null ? undefined : child(view, "groupBy");
    let groupBy: { property: string; expr: Expr; descending: boolean } | null = null;
    if (groupNode !== undefined) {
      const property = groupNode.kind === "map" ? scalarOf(groupNode, "property") : null;
      if (groupNode.kind !== "map" || property === null) throw invalid("groupBy needs a property.");
      const direction = scalarOf(groupNode, "direction");
      const descending = direction !== null && /^desc$/i.test(direction);
      if (direction !== null && !descending && !/^asc$/i.test(direction)) sortWarnings.push({ code: "sort-direction", message: `groupBy direction "${direction}" is neither ASC nor DESC; grouping ascending`, expression: property, position: 0 });
      groupBy = { property, expr: column(property, evaluator), descending };
    }
    // A header sort by the grouped column orders the groups, and the rows keep the view's sort within them (spec 5.4).
    const byGroup = sort !== undefined && groupBy !== null && sort.column === groupBy.property;
    if (byGroup) groupBy = { ...groupBy!, descending: sort!.direction === "DESC" };
    const keys = sort === undefined || byGroup ? written : [{ expr: cells[columns.indexOf(sort.column)]!, descending: sort.direction === "DESC" }];
    const limitText = view === null ? null : scalarOf(view, "limit");
    let limit: number | null = null;
    if (limitText !== null) {
      const n = wholeNumber(limitText);
      if (n === null || n < 0) throw invalid("limit is not a whole number.");
      limit = n;
    }
    if (rows !== undefined && !(Number.isInteger(rows) && rows >= 0)) throw new RangeError("rows is not a whole number.");
    // The view's summaries: a column it shows and a summary of the base's or a built-in (the base's first); any other
    // warns, and is left out.
    const summaryNode = view === null ? undefined : child(view, "summaries");
    if (summaryNode !== undefined && summaryNode.kind !== "map") throw invalid("summaries is not a map of columns and summaries.");
    const summaryWarnings: QueryWarning[] = [];
    const asked: Array<{ column: string; fn: string; index: number; summary: (values: readonly Value[]) => QuerySummary }> = [];
    for (const [k, v] of summaryNode?.entries ?? []) {
      const [col, fn] = [textOf(k), textOf(v)];
      const index = columns.indexOf(col);
      const own = this.summaries.get(fn);
      const builtIn = BUILT_INS.get(fn);
      if (index < 0) summaryWarnings.push({ code: "unknown-summary", message: `The view shows no column '${col}' to summarise; its summary is left out.`, expression: col, position: 0 });
      else if (own === undefined && builtIn === undefined) summaryWarnings.push({ code: "unknown-summary", message: `Kumbu² knows no summary '${fn}'; it is left out.`, expression: fn, position: 0 });
      else if (own !== undefined) {
        const expr = inExpression(own, () => evaluator.compile(own));
        asked.push({ column: col, fn, index, summary: (values) => ({ column: col, fn, value: evaluator.evaluate(expr, summaryScope(values)), skipped: 0 }) });
      } else asked.push({ column: col, fn, index, summary: (values) => ({ column: col, fn, value: builtIn!.gives(values), skipped: values.filter((x) => x.kind !== "null" && !builtIn!.takes(x)).length }) });
    }
    const cut = rows ?? limit ?? Number.POSITIVE_INFINITY;

    const files = [...notes];
    const vault = new QueryVault(files);
    // A summary's formula reads values as a property of a note of its own, and this as the view's other expressions do.
    const summaryScope = (values: readonly Value[]): Scope => ({ note: new QueryNote("", "", { values: new Map([["values", listValue(values)]]), problem: null }), this: self, now, vault });
    const kept = files
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map((note): Scope => ({ note, this: self, now, vault }))
      .filter((scope) => filter.every((f) => f(scope) === true))
      .map((scope) => ({ scope, keys: keys.map((k) => evaluator.evaluate(k.expr, scope)) }));
    // A stable sort (as Array.prototype.sort is): ties keep the notes in path order.
    if (keys.length > 0) kept.sort((x, y) => keyOrder(x.keys, y.keys, keys.map((k) => k.descending)));

    // The limit cuts the sorted rows, and what it keeps is grouped (spec §0b item 2). Rows of one value make one group,
    // in the view's sort; the groups go by their value as a sort key does, those of values without an order (checkboxes,
    // lists) as their first rows came.
    // The summaries take the rows the view's limit keeps (and each group's of them), whatever a screen shows of them.
    let shown = kept.slice(0, cut);
    const summarised = kept.slice(0, limit ?? Number.POSITIVE_INFINITY);
    const summariesOf = (of: typeof kept) => asked.map((a) => a.summary(of.map((r) => evaluator.evaluate(cells[a.index]!, r.scope))));
    let groups: QueryGroup[] | null = null;
    if (groupBy !== null) {
      const by = groupBy;
      const bucketsOf = (of: typeof kept) => {
        const buckets = new Map<string, { value: Value; rows: typeof kept }>();
        for (const r of of) {
          const value = evaluator.evaluate(by.expr, r.scope);
          const key = uniqueKey(value);
          const bucket = buckets.get(key);
          if (bucket === undefined) buckets.set(key, { value, rows: [r] });
          else bucket.rows.push(r);
        }
        return buckets;
      };
      const ordered = [...bucketsOf(shown).entries()].sort(([, x], [, y]) => keyOrder([x.value], [y.value], [by.descending]));
      const whole = asked.length === 0 ? new Map() : bucketsOf(summarised);
      groups = ordered.map(([key, b]) => ({ property: by.property, value: b.value, count: b.rows.length, summaries: asked.length === 0 ? [] : summariesOf(whole.get(key)!.rows) }));
      shown = ordered.flatMap(([, b]) => b.rows);
    }

    return {
      view: name,
      columns,
      rows: shown.map((r) => ({ note: r.scope.note, cells: cells.map((c) => evaluator.evaluate(c, r.scope)) })),
      groups,
      summaries: summariesOf(summarised),
      total: kept.length,
      limit,
      warnings: [...(view === null ? [] : viewWarnings(view)), ...evaluator.warnings, ...sortWarnings, ...summaryWarnings],
    };
  }
}

// A filter is an expression or a group of exactly one of and, or and not, whose items are filters, as Obsidian reads it.
function checkGroups(node: YamlNode, depth: number): void {
  if (depth > ExpressionParser.MAX_DEPTH) throw invalid("The filters are nested too deeply.");
  if (node.kind === "scalar") return;
  const entry = node.kind === "map" && node.entries.length === 1 ? node.entries[0]! : null;
  if (entry === null || entry[0].kind !== "scalar" || !["and", "or", "not"].includes(entry[0].value) || entry[1].kind !== "seq")
    throw invalid('"filters" may only have one of an "and", "or", or "not" keys');
  for (const item of entry[1].items) checkGroups(item, depth + 1);
}

// A filter is an expression, or a group (Base.parse has checked its shape): and (all), or (one), not (none of its items). Null is an error, which drops the
// row whatever the group, as && and || pass an error on; the items are read in order, as they read theirs.
function compileFilter(node: YamlNode, evaluator: Evaluator, depth: number): (scope: Scope) => boolean | null {
  if (depth > ExpressionParser.MAX_DEPTH) throw invalid("The filters are nested too deeply.");
  if (node.kind === "scalar") {
    const text = node.value;
    const expr = inExpression(text, () => evaluator.compile(text));
    return (scope) => {
      const value = evaluator.evaluate(expr, scope);
      return value.kind === "error" ? null : truthy(value);
    };
  }

  const [key, value] = (node as YamlMap).entries[0]!;
  const kind = (key as Extract<YamlNode, { kind: "scalar" }>).value;
  const parts = (value as Extract<YamlNode, { kind: "seq" }>).items.map((i) => compileFilter(i, evaluator, depth + 1));

  // and is settled by the first item that fails, or and not by the first that holds.
  const settles = kind !== "and";
  return (scope) => {
    for (const part of parts) {
      const holds = part(scope);
      if (holds === null) return null;
      if (holds === settles) return kind === "or";
    }
    return kind !== "or";
  };
}

// file.x and formula.x are expressions; note.x and any other name are a property, so a name with spaces needs no quotes.
function column(id: string, evaluator: Evaluator): Expr {
  if (id.startsWith("file.") || id.startsWith("formula.")) return inExpression(id, () => evaluator.compile(id));
  const property = id.startsWith("note.") ? id.slice(5) : id;
  return {
    kind: "index",
    target: { kind: "name", name: "note", position: 0 },
    index: { kind: "literal", value: textValue(property), position: 0 },
    position: 0,
  };
}

// Orders rows by their sort keys: within a type as `compare` does, empty values and then errors last in either
// direction, values of different types by type.
function keyOrder(x: readonly Value[], y: readonly Value[], descending: readonly boolean[]): number {
  for (let i = 0; i < descending.length; i++) {
    const [a, b] = [x[i]!, y[i]!];
    if (last(a) + last(b) > 0) {
      if (last(a) === last(b)) continue;
      return last(a) - last(b);
    }

    const order = ordered(a, b);
    if (order !== 0) return descending[i] ? -order : order;
  }
  return 0;
}

// Empty values go after the others, and errors after them, whichever the direction.
const last = (v: Value): number => (v.kind === "null" ? 1 : v.kind === "error" ? 2 : 0);
