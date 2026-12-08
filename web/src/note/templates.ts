// SPDX-License-Identifier: AGPL-3.0-or-later
import { fileKindOfEntry, findFolder, type TreeFolder } from "../api/notes";
import { folderOf, titleOf } from "../api/paths";
import { i18n } from "../i18n/i18n";
import { namesOf, type Names } from "./momentNames";
import { wordMatch } from "../palette/filter";
import { frontmatterEnd, mergeProperties, yamlValue, type Merged } from "./frontmatterText";
import { parseProperties } from "./properties";
import type { Edit } from "./textEdit";

/**
 * What a template's placeholders are filled with: the note's name without `.md`, the moment, the user's zone, and the
 * language days and months are named in: the interface's, as Obsidian names them in its own.
 */
export type Context = { title: string; now: Date; zone: string; language?: string };

type Parts = Record<"year" | "month" | "day" | "hour" | "minute" | "second", string> & { weekday: number; names: Names };

/** The moment's parts in `zone`, with the names of `language`; the browser's zone for one `Intl` doesn't know. */
function partsOf(now: Date, zone: string, language: string): Parts {
  const read = (timeZone: string | undefined) => {
    // h23: midnight is 00, where some engines' hour12: false says 24.
    const options: Intl.DateTimeFormatOptions = { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23", timeZone };
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", options).formatToParts(now).map((x) => [x.type, x.value]));
    const weekday = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day))).getUTCDay();
    return { ...p, weekday, names: namesOf(language) } as Parts;
  };
  try {
    return read(zone);
  } catch {
    return read(undefined);
  }
}

const pad = (n: string) => n.padStart(2, "0");

// Moment's format context for the month (its uk locale): a day before it, `D MMMM`, takes the genitive.
const dayBefore = /D[oD]?(\[[^[\]]*\]|\s)+MMMM?/;

const tokens: Record<string, (p: Parts, format: string) => string> = {
  YYYY: (p) => p.year,
  YY: (p) => p.year.slice(-2),
  MMMM: (p, format) => (dayBefore.test(format) ? (p.names.monthsOfDay ?? p.names.months) : p.names.months)[Number(p.month) - 1],
  MMM: (p) => p.names.monthsShort[Number(p.month) - 1],
  MM: (p) => pad(p.month),
  M: (p) => String(Number(p.month)),
  DD: (p) => pad(p.day),
  D: (p) => String(Number(p.day)),
  Do: (p) => p.names.ordinal(Number(p.day)),
  dddd: (p) => p.names.weekdays[p.weekday],
  ddd: (p) => p.names.weekdaysShort[p.weekday],
  HH: (p) => pad(p.hour),
  H: (p) => String(Number(p.hour)),
  mm: (p) => pad(p.minute),
  ss: (p) => pad(p.second),
};

// Moment's tokens, read as Moment reads them (its format regex), so that one this doesn't fill (`DDDD`, `Wo`) stays
// as written rather than come out half-filled; `[…]` is text.
const token = /\[([^\]]*)\]|Mo|M{1,4}|Do|DDDo|D{1,4}|d{2,4}|do?|w[ow]?|W[oW]?|Qo?|N{1,5}|Y{5,6}|YYYY|YY|y{2,4}|yo?|gg(?:ggg?)?|GG(?:GGG?)?|[eEaAxX]|hh?|HH?|kk?|mm?|ss?|S{1,9}|zz?|ZZ?/g;

/** The moment in `zone` as a Moment format (`dddd, MMMM Do YYYY`) of the tokens above; any other text, and any other token, stays as written. */
export function formatMoment(now: Date, zone: string, format: string, language = i18n.language): string {
  return formatParts(partsOf(now, zone, language), format);
}

const formatParts = (parts: Parts, format: string) =>
  format.replace(token, (match, literal: string | undefined) => literal ?? tokens[match]?.(parts, format) ?? match);

/**
 * The text with `{{title}}`, `{{date}}`, `{{time}}`, `{{date:FORMAT}}` and `{{time:FORMAT}}` filled in, as Obsidian's
 * core Templates fills them. Anything else in braces, and Templater's `<% %>`, stays as written.
 */
// The moment's parts once per insertion, not per placeholder or per property: `Intl` is slow to set up.
const partsFor = new WeakMap<Context, Parts>();

export function fillPlaceholders(text: string, at: Context): string {
  // A format within a line and of at most 100 characters: an unclosed `{{date:` is never read to the end of the text,
  // so a template full of them fills in linear time; a longer format stays as written.
  return text.replace(/\{\{(title|date|time)(?::([^}\n]{0,100}))?\}\}/g, (match, name: string, format: string | undefined) => {
    if (name === "title") return format === undefined ? at.title : match;
    let parts = partsFor.get(at);
    if (!parts) partsFor.set(at, (parts = partsOf(at.now, at.zone, at.language ?? i18n.language)));
    return formatParts(parts, format || (name === "date" ? "YYYY-MM-DD" : "HH:mm"));
  });
}


/**
 * A filled value that is a date, a time or a number, which YAML (and Obsidian) read as such where written plain; a
 * colon before a space or the end (`10 : 30`, `10:`) would make it a key, which YAML refuses there.
 */
const dateLike = (v: string) => /^\d[\d :.T+-]*$/.test(v) && !/:(\s|$)/.test(v);

/** A template's properties and body, its placeholders filled; null for properties it has that can't be read. */
function readTemplate(template: string, at: Context): { props: Merged[] | null; body: string } {
  const lines = template.replace(/^\uFEFF/, "").split("\n");
  const end = frontmatterEnd(lines);
  if (end < 0) return { props: [], body: fillPlaceholders(lines.join("\n"), at) };
  const yaml = lines.slice(1, end);
  const body = fillPlaceholders(lines.slice(end + 1).join("\n"), at);
  const props = parseProperties(yaml.join("\n"));
  if (!props) return { props: null, body };
  // Each key's line, the first that names it, found once rather than once per property.
  const lineOf = new Map<string, string>();
  for (const l of yaml) {
    if (!/^[^\s:#][^:]*:/.test(l)) continue;
    const key = l.slice(0, l.indexOf(":")).trim();
    if (!lineOf.has(key)) lineOf.set(key, l.replace(/\r$/, ""));
  }
  return {
    body,
    props: props.map(({ key, value }): Merged => {
      if (Array.isArray(value)) return { key, value: value.map((v) => fillPlaceholders(v, at)) };
      const filled = fillPlaceholders(value, at);
      // `created: {{date}}` stays a date for Obsidian.
      const line = lineOf.get(key)!;
      const raw = fillPlaceholders(line.slice(line.indexOf(":") + 1).trim(), at);
      // As the template writes it only where that is how it would be written anyway, or where it is a date, a time or
      // a number that reads back as written: parseProperties is too lenient to vouch for other quoting (`'Bob's plan'`).
      const keep = raw === yamlValue(filled) || (dateLike(filled) && parseProperties(`k: ${raw}`)?.[0]?.value === filled);
      return { key, value: filled, written: keep ? raw : yamlValue(filled) };
    }),
  };
}

/**
 * Inserting a template into the note's text `value` with `start`–`end` selected: its body at the caret (below the
 * properties when the caret is in them), replacing the selection as typing would; its properties merged into the
 * note's (`mergeProperties`). One edit, from the first change to the caret, so it is one undo step; the caret after
 * the body. A hint says why properties weren't added.
 */
export function templateEdit(value: string, start: number, end: number, template: string, at: Context): { edit: Edit; hint: string | null } {
  const { props, body: filled } = readTemplate(template, at);
  let merged = value;
  let hint: string | null = props ? null : i18n.t("note.templates.templateUnreadable");
  if (props?.length) {
    const result = mergeProperties(value, props);
    if ("content" in result) merged = result.content;
    else hint = i18n.t(result.refused === "unreadable" ? "note.templates.noteUnreadable" : "note.templates.notMerged");
  }
  // Where the note's body starts: past its frontmatter's closing line (and its BOM).
  const bom = value.startsWith("\uFEFF") ? 1 : 0;
  const lines = value.slice(bom).split("\n");
  const close = frontmatterEnd(lines);
  const floor = close < 0 ? bom : bom + lines.slice(0, close + 1).join("\n").length + (close + 1 < lines.length ? 1 : 0);
  // The body in the note's line endings, where it has any; on a line of its own after a closing `---` that ends the note.
  const eol = lines.length > 1 ? (lines[0].endsWith("\r") ? "\r\n" : "\n") : null;
  const converted = eol ? filled.replace(/\r?\n/g, eol) : filled;
  const body = close >= 0 && close + 1 === lines.length ? (lines[close].endsWith("\r") ? "\n" : eol) + converted : converted;
  const from = Math.max(start, floor);
  const to = Math.max(end, from);
  // The merge changes only what is above the body.
  const shift = merged.length - value.length;
  const next = merged.slice(0, from + shift) + body + value.slice(to);
  let first = 0;
  while (first < from && value[first] === next[first]) first++;
  const caret = from + shift + body.length;
  return { edit: { start: first, end: to, text: next.slice(first, next.length - (value.length - to)), selStart: caret, selEnd: caret }, hint };
}

/** The folder a vault's templates are in, by convention as `Board` is a board's: `Templates` at its top, this spelling. */
export const templatesFolder = (vault: string) => `/${vault}/Templates`;

/**
 * The notes in the vault's templates folder and below it, not its attachments, nor `writing`, the note they'd go into,
 * nor a folder's default template (`_template.md`, ADR 0122), which is the folder's, not one to choose.
 */
export function templatePaths(root: TreeFolder, vault: string, writing: string): string[] {
  const folder = findFolder(root, templatesFolder(vault));
  const walk = (f: TreeFolder): string[] => [
    ...f.notes.filter((n) => fileKindOfEntry(n) === "note" && n.path !== writing && !/(^|\/)_template\.md$/i.test(n.path)).map((n) => n.path),
    ...f.folders.flatMap(walk),
  ];
  return folder ? walk(folder) : [];
}

/** A template as the list shows it: its name, and its sub-folder below the templates folder (`Daily / Work`, or none). */
export type Template = { path: string; name: string; folder: string };

/** The templates holding every word of the query in their sub-folder or name, those where each starts a word first, then by name. */
export function findTemplates(paths: string[], vault: string, query: string): Template[] {
  const match = wordMatch(query);
  const top = templatesFolder(vault);
  return paths
    .flatMap((path) => {
      const template = { path, name: titleOf(path), folder: folderOf(path).slice(top.length + 1).split("/").join(" / ") };
      const rank = match(`${template.folder} ${template.name}`);
      return rank === null ? [] : [{ template, rank }];
    })
    .sort((a, b) => a.rank - b.rank || a.template.name.localeCompare(b.template.name) || a.template.path.localeCompare(b.template.path))
    .map(({ template }) => template);
}
