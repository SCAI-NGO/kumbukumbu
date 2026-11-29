// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A table's settings comment (block editors spec §4.7, ADR 0052): `<!-- kumbu:table`, a few lines of YAML, `-->`,
 * directly above the header. Its top-level keys are sections; `formats` maps column names to formats, and every other
 * section is kept line for line, for what later features write there. No YAML library: the subset is a map of maps of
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
};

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
  const formats: [string, string][] = [];
  for (const line of sections.find((s) => s.key === "formats")?.lines.slice(1) ?? []) {
    if (line.trim() === "" || /^[ \t]*#/.test(line)) continue;
    const pair = entryOf(line);
    if (!pair) return null;
    formats.push(pair);
  }
  return { sections, formats };
}

/** A column's name as a key: plain where YAML reads it back as the same text, else double-quoted. */
export function key(name: string) {
  const plain = /^[A-Za-z_][\w .()/-]*$/.test(name) && !/[ ]$/.test(name) && !/^(true|false|null|yes|no|on|off|y|n|~)$/i.test(name);
  return plain ? name : `"${name.replace(/["\\]/g, "\\$&")}"`;
}

/**
 * The comment's body with `formats` as given (text formats left out), and the `chart` section's lines where given (null
 * takes it out, undefined keeps it as it was), the other sections as they were; null where no section is left, and the
 * table has no comment.
 */
export function writeSettings(old: Settings | null, formats: [string, string][], chart?: string[] | null): string[] | null {
  const own = formats.filter(([, e]) => e !== "" && e !== "text");
  const section = own.length ? { key: "formats", lines: ["formats:", ...own.map(([n, e]) => `  ${key(n)}: ${e}`)] } : null;
  const chartSection = chart ? { key: "chart", lines: chart } : null;
  let sections = (old?.sections ?? []).flatMap((s) => (s.key === "formats" ? (section ? [section] : []) : [s]));
  if (section && !sections.includes(section)) sections.unshift(section);
  if (chart !== undefined) {
    sections = sections.flatMap((s) => (s.key === "chart" ? (chartSection ? [chartSection] : []) : [s]));
    if (chartSection && !sections.includes(chartSection)) sections.push(chartSection);
  }
  if (!sections.some((s) => s.key !== "")) return null;
  return sections.flatMap((s) => s.lines);
}
