// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A table's settings comment (block editors spec §4.7, ADR 0052): `<!-- kumbu:table`, a few lines of YAML, `-->`,
 * directly above the header. Its top-level keys are sections; `formats`, `formulas` and `summaries` map column names to a
 * column's format, formula and summary (table formulas spec §2), and every other section is kept line for line, for what
 * later features write there. No YAML library: the subset is a map of maps of
 * one-line values, as the editor writes it.
 */

export const OPEN = "<!-- kumbu:table";
export const CLOSE = "-->";

/** Lines a settings comment may have, its open and close included; a longer one is an ordinary comment. */
export const MAX_LINES = 1000;

export type Settings = {
  /** Every section in the order written: its key and its lines (the key's own first). */
  sections: { key: string; lines: string[] }[];
  /** The `formats` section read: a column's name and its entry. */
  formats: [string, string][];
  /** The `formulas` and `summaries` sections read, the same way. */
  formulas: [string, string][];
  summaries: [string, string][];
};

/** The sections read as maps of column names. */
export const COLUMN_SECTIONS = ["formats", "formulas", "summaries"] as const;
export type ColumnSection = (typeof COLUMN_SECTIONS)[number];

export const isOpen = (line: string) => line.trimEnd() === OPEN;
export const isClose = (line: string) => line.trim() === CLOSE;

const unquote = (v: string) => {
  const t = v.trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(t)) return t.slice(1, -1).replace(/\\(["\\])/g, "$1");
  return /^'(?:[^']|'')*'$/.test(t) ? t.slice(1, -1).replace(/''/g, "'") : t;
};

/** `  name: value`, indented, the name plain (up to its first `: `) or quoted; null for any other line. */
export function entryOf(line: string): [string, string] | null {
  if (!/^[ \t]/.test(line)) return null;
  const t = line.trim();
  const q = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]*:(?:[ \t]+|$)/.exec(t);
  if (q) return [unquote(q[1]), unquote(t.slice(q[0].length))];
  const at = t.search(/:(?:[ \t]|$)/);
  if (at <= 0 || /^["'#]/.test(t)) return null;
  return [t.slice(0, at).trimEnd(), unquote(t.slice(at + 1))];
}

/**
 * The settings of the comment's body (the lines between its open and its close, without their prefix); null where it
 * isn't the subset this reads, and the comment is an ordinary one.
 */
export function readSettings(body: string[]): Settings | null {
  const sections: Settings["sections"] = [];
  for (const line of body) {
    if (line.trim() === "" || /^[ \t]*#/.test(line)) {
      if (sections.length) sections[sections.length - 1].lines.push(line);
      else sections.push({ key: "", lines: [line] });
      continue;
    }
    const top = /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*$/.exec(line);
    if (top) sections.push({ key: top[1], lines: [line] });
    else if (/^[ \t]/.test(line) && sections.length && sections[sections.length - 1].key !== "") sections[sections.length - 1].lines.push(line);
    else return null;
  }
  const read: Record<ColumnSection, [string, string][]> = { formats: [], formulas: [], summaries: [] };
  for (const name of COLUMN_SECTIONS)
    for (const line of sections.find((s) => s.key === name)?.lines.slice(1) ?? []) {
      if (line.trim() === "" || /^[ \t]*#/.test(line)) continue;
      const pair = entryOf(line);
      if (!pair) return null;
      read[name].push(pair);
    }
  return { sections, ...read };
}

/** A column's name as a key: plain where YAML reads it back as the same text, else double-quoted. */
export function key(name: string) {
  const plain = /^[A-Za-z_][\w .()/-]*$/.test(name) && !/[ ]$/.test(name) && !/^(true|false|null|yes|no|on|off|y|n|~)$/i.test(name);
  return plain ? name : `"${name.replace(/["\\]/g, "\\$&")}"`;
}

/** A value as the editor writes it: plain where it reads back as itself, else double-quoted (a formula, as a rule). */
function scalar(v: string) {
  return /^[\w.:-]+$/.test(v) && !/^(true|false|null|yes|no|on|off|y|n|~)$/i.test(v) ? v : `"${v.replace(/["\\]/g, "\\$&")}"`;
}

/** What the editor writes of a table's settings: each column section's entries, and the `chart` and `source` sections' lines. */
export type Written = Record<ColumnSection, [string, string][]> & {
  /** null takes the section out, undefined keeps it as it was. */
  chart?: string[] | null;
  source?: string[] | null;
};

/**
 * The named source a table is updated from (update tables from source spec §3, ADR 0086): `note`, the source note's path
 * in the table's vault (`/Sources/heating.md`), and the table's values of its parameters, by name.
 */
export type SourceRef = { note: string; params: [string, string][] };

/** The `source` section read; null where there is none, or it names no note (the section is then kept as it is). */
export function readSource(settings: Settings | null): SourceRef | null {
  const lines = settings?.sections.find((s) => s.key === "source")?.lines.slice(1) ?? [];
  let note: string | null = null;
  const params: [string, string][] = [];
  for (const line of lines) {
    if (line.trim() === "" || /^[ \t]*#/.test(line)) continue;
    const pair = entryOf(line);
    if (!pair) return null;
    if (pair[0] === "note") note = pair[1];
    else params.push(pair);
  }
  return note ? { note, params } : null;
}

/** A path as a value: plain where it is one YAML reads back as itself, else double-quoted. */
const pathValue = (v: string) => (/^\/[\w./-]*$/.test(v) ? v : `"${v.replace(/["\\]/g, "\\$&")}"`);

/** The `source` section's lines for `ref`; null for none. */
export function sourceLines(ref: SourceRef | null | undefined): string[] | null {
  if (!ref) return null;
  return ["source:", `  note: ${pathValue(ref.note)}`, ...ref.params.map(([n, v]) => `  ${key(n)}: ${scalar(v)}`)];
}

/**
 * The comment's body with the column sections as given (empty entries and text formats left out) and the `chart`
 * section's lines, the other sections as they were; new sections in the order formats, formulas, summaries, chart. Null
 * where no section is left, and the table has no comment.
 */
export function writeSettings(old: Settings | null, written: Written): string[] | null {
  let sections = old?.sections.slice() ?? [];
  const place = (name: string, lines: string[] | null, before: string[]) => {
    const at = sections.findIndex((s) => s.key === name);
    if (at >= 0) {
      sections = lines ? sections.map((s, i) => (i === at ? { key: name, lines } : s)) : sections.filter((_, i) => i !== at);
      return;
    }
    if (!lines) return;
    // A new section goes before the first of those that follow it in the editor's order, else last.
    const next = sections.findIndex((s) => before.includes(s.key));
    sections.splice(next === -1 ? sections.length : next, 0, { key: name, lines });
  };
  if (written.source !== undefined) place("source", written.source, [...COLUMN_SECTIONS, "chart"]);
  const order = [...COLUMN_SECTIONS, "chart"];
  for (const name of COLUMN_SECTIONS) {
    const own = written[name].filter(([, e]) => e !== "" && !(name === "formats" && e === "text"));
    const lines = own.length ? [`${name}:`, ...own.map(([n, e]) => `  ${key(n)}: ${name === "formats" ? e : scalar(e)}`)] : null;
    place(name, lines, order.slice(order.indexOf(name) + 1));
  }
  if (written.chart !== undefined) place("chart", written.chart, []);
  if (!sections.some((s) => s.key !== "")) return null;
  return sections.flatMap((s) => s.lines);
}
