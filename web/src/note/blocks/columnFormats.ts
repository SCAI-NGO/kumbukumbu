// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A table's formats per column (block editors spec §4.7, ADR 0052): the line `<!-- kumbu:table cols="…" -->` above
 * the header, an entry per column, and the raw values its cells hold. No React; Read mode and the editor share it.
 */

export type Format =
  | { kind: "text" }
  | { kind: "number"; decimals?: number }
  | { kind: "currency"; code: string; decimals?: number }
  | { kind: "percent"; decimals?: number }
  | { kind: "date" };

export type FormatLine = { attrs: [string, string][]; cols: string[] };

const lineForm = /^<!--[ \t]+kumbu:table((?:[ \t]+[a-z][a-z0-9-]*="[^"]*")*)[ \t]*-->[ \t\r]*$/;
const attrForm = /([a-z][a-z0-9-]*)="([^"]*)"/g;

/** The format line's attributes and its columns' entries, or null for any other line (an ordinary comment). */
export function readFormatLine(content: string): FormatLine | null {
  const match = lineForm.exec(content);
  if (!match) return null;
  const attrs = [...match[1].matchAll(attrForm)].map((m): [string, string] => [m[1], m[2]]);
  const cols = attrs.find(([name]) => name === "cols")?.[1];
  return { attrs, cols: cols === undefined ? [] : cols.split(",").map((e) => e.trim()) };
}

const isText = (entry: string) => parseFormat(entry).kind === "text";

/**
 * The format line for `cols`, its entries trimmed to the last that isn't text, the other attributes kept in their
 * places; null where nothing is left to write.
 */
export function writeFormatLine(attrs: [string, string][], cols: string[]): string | null {
  const last = cols.findLastIndex((e) => !isText(e));
  const value = cols
    .slice(0, last + 1)
    .map((e) => (isText(e) ? "text" : e))
    .join(", ");
  const kept: [string, string][] = attrs.filter(([name]) => name !== "cols");
  if (last >= 0) {
    const at = attrs.findIndex(([name]) => name === "cols");
    kept.splice(at === -1 ? kept.length : at, 0, ["cols", value]);
  }
  return kept.length ? `<!-- kumbu:table${kept.map(([n, v]) => ` ${n}="${v}"`).join("")} -->` : null;
}

/** Whether two columns' formats say the same: what a line holds, not how it spells it. */
export const sameFormats = (a: string[], b: string[]) => {
  const norm = (cols: string[]) => cols.map((e) => (isText(e) ? "" : e)).join("\0").replace(/\0*$/, "");
  return norm(a) === norm(b);
};

const decimalsOf = (d: string | undefined) => (d === undefined ? undefined : /^[0-6]$/.test(d) ? Number(d) : null);

/** A column's entry read; anything not known is text, and is kept as written. */
export function parseFormat(entry: string): Format {
  const [kind, a, b, ...rest] = entry.split(":");
  if (rest.length) return { kind: "text" };
  if ((kind === "number" || kind === "percent") && b === undefined) {
    const decimals = decimalsOf(a);
    if (decimals !== null) return decimals === undefined ? { kind } : { kind, decimals };
  }
  if (kind === "currency" && a !== undefined && /^[A-Z]{3}$/.test(a)) {
    const decimals = decimalsOf(b);
    if (decimals !== null) return decimals === undefined ? { kind, code: a } : { kind, code: a, decimals };
  }
  if (kind === "date" && a === undefined) return { kind };
  return { kind: "text" };
}

/** A format as its entry; text is the empty one. */
export function formatEntry(f: Format): string {
  const d = "decimals" in f && f.decimals !== undefined ? `:${f.decimals}` : "";
  return f.kind === "text" ? "" : f.kind === "currency" ? `currency:${f.code}${d}` : f.kind === "date" ? "date" : `${f.kind}${d}`;
}

const rawNumber = /^-?\d+(\.\d+)?$/;
const rawDate = /^(\d{4})-(\d{2})-(\d{2})$/;

function dateOf(raw: string) {
  const m = rawDate.exec(raw);
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.getUTCMonth() === Number(m[2]) - 1 && date.getUTCDate() === Number(m[3]) ? date : null;
}

/** Whether `raw` is a raw value of the column's format; an empty cell is one of every format. */
export function isRawValue(raw: string, entry: string) {
  const f = parseFormat(entry);
  if (f.kind === "text" || raw === "") return true;
  return f.kind === "date" ? dateOf(raw) !== null : rawNumber.test(raw);
}

const fractionDigits = (raw: string) => raw.split(".")[1]?.length ?? 0;

/** A cell shown in its column's format in `locale`; null where it is shown as written (text, empty, not a raw value). */
export function formatCell(raw: string, entry: string, locale: string): string | null {
  const f = parseFormat(entry);
  if (f.kind === "text" || raw === "" || !isRawValue(raw, entry)) return null;
  if (f.kind === "date") return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(dateOf(raw)!);
  const value = Number(raw);
  const digits = (auto: number) => (f.decimals === undefined ? { maximumFractionDigits: Math.min(auto, 20) } : { minimumFractionDigits: f.decimals, maximumFractionDigits: f.decimals });
  if (f.kind === "percent") return new Intl.NumberFormat(locale, { style: "percent", ...digits(Math.max(0, fractionDigits(raw) - 2)) }).format(value);
  if (f.kind === "currency") {
    try {
      const own = f.decimals === undefined ? {} : digits(0);
      return new Intl.NumberFormat(locale, { style: "currency", currency: f.code, ...own }).format(value);
    } catch {
      // A code Intl doesn't know: the number.
    }
  }
  return new Intl.NumberFormat(locale, digits(fractionDigits(raw))).format(value);
}

/** A cell as To CSV writes it: the raw value, with a decimal comma in a numeric column where the delimiter asks. */
export function csvValue(raw: string, entry: string, decimalComma: boolean) {
  const kind = parseFormat(entry).kind;
  return decimalComma && (kind === "number" || kind === "currency" || kind === "percent") && rawNumber.test(raw) ? raw.replace(".", ",") : raw;
}
