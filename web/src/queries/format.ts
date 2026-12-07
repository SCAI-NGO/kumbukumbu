// SPDX-License-Identifier: AGPL-3.0-or-later
import { inVault, titleOf } from "../api/paths";
import { field } from "../note/blocks/csv";
import { formatLocale, i18n } from "../i18n/i18n";
import type { Cell, QueryRun } from "./contract";

type Unit = "month" | "day" | "hour" | "minute" | "second" | "millisecond";
// The words of a run's counts and durations, in the interface's language: these are called while rendering.
const plural = (n: number, unit: Unit | "rows" | "groups") => i18n.t(`queries.format.${unit}`, { count: n, n: n.toLocaleString(formatLocale()) });
const MS_UNITS: [Unit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
  ["second", 1000],
  ["millisecond", 1],
];

/**
 * A duration in words, its two largest units in a row: "2 months 3 days", "3 days 4 hours", "1 minute 30 seconds".
 * Months and days stay as the engine counts them (their lengths vary), the milliseconds are split.
 */
export function durationWords(d: { months: number; days: number; ms: number }): string {
  const sign = d.months < 0 || d.days < 0 || d.ms < 0 ? "−" : "";
  let rest = Math.round(Math.abs(d.ms));
  const amounts: [Unit, number][] = [["month", Math.abs(d.months)], ["day", Math.abs(d.days)]];
  for (const [unit, size] of MS_UNITS) {
    const n = Math.floor(rest / size);
    rest -= n * size;
    if (unit === "day") amounts[1][1] += n;
    else amounts.push([unit, n]);
  }
  const first = amounts.findIndex(([, n]) => n > 0);
  if (first < 0) return plural(0, "second");
  const shown = amounts.slice(first, first + 2).filter(([, n]) => n > 0);
  return sign + shown.map(([unit, n]) => plural(n, unit)).join(" ");
}

/** The engine's dates are ISO without a zone: a time on the reader's own clock. */
export function parseDate(v: string): Date {
  const [d, t = "00:00:00"] = v.split("T");
  const [y, m, day] = d.split("-").map(Number);
  const [h = 0, mi = 0, s = 0] = t.split(":").map((x) => Number.parseFloat(x));
  return new Date(y, m - 1, day, h, mi, Math.floor(s));
}

export function formatNumber(v: number | "NaN" | "Infinity" | "-Infinity", locale?: string): string {
  if (v === "NaN") return "NaN";
  if (v === "Infinity") return "∞";
  if (v === "-Infinity") return "−∞";
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 10 }).format(v);
}

export function formatDate(v: string, time: boolean, locale?: string): string {
  const date = parseDate(v);
  if (Number.isNaN(date.getTime())) return v;
  return new Intl.DateTimeFormat(locale, time ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" }).format(date);
}

/** A link's name as the table shows it: its display text, else the note's title. */
export const linkName = (c: { path: string; display: string | null }) => c.display ?? titleOf(c.path);

/** A cell as plain text, as the table shows it: what its accessible name and a Markdown copy say. */
export function cellText(cell: Cell, locale?: string): string {
  switch (cell.t) {
    case "null":
      return "";
    case "text":
    case "regex":
      return cell.v;
    case "checkbox":
      return cell.v ? "✓" : "–";
    case "number":
      return formatNumber(cell.v, locale);
    case "date":
      return formatDate(cell.v, cell.time, locale);
    case "duration":
      return durationWords(cell);
    case "list":
      return cell.v.map((c) => cellText(c, locale)).join(", ");
    case "object":
      return `{${cell.v.map(([k, c]) => `${k}: ${cellText(c, locale)}`).join(", ")}}`;
    case "link":
      return linkName(cell);
    case "file":
      return titleOf(cell.path);
    case "error":
      return i18n.t("queries.format.error", { message: cell.message });
  }
}

/** A cell for a spreadsheet: raw values (ISO dates, plain numbers), so they stay values there. */
export function rawText(cell: Cell): string {
  switch (cell.t) {
    case "checkbox":
      return cell.v ? "true" : "false";
    case "number":
      return String(cell.v);
    case "date":
      return cell.v;
    case "duration":
      return cell.months === 0 && cell.days === 0 ? String(cell.ms) : durationWords(cell);
    case "list":
      return cell.v.map(rawText).join(", ");
    case "object":
      return `{${cell.v.map(([k, c]) => `${k}: ${rawText(c)}`).join(", ")}}`;
    default:
      return cellText(cell);
  }
}

/** "12 rows", "10 of 12", "11 rows · 5 groups" (F1); `shown` where the screen cuts what the run gave. */
export function countText(run: Pick<QueryRun, "rows" | "total" | "groups">, shown = run.rows.length): string {
  const n = (x: number) => x.toLocaleString(formatLocale());
  const rows = shown < run.total ? i18n.t("queries.format.shownOf", { shown: n(shown), total: n(run.total) }) : plural(run.total, "rows");
  return run.groups ? `${rows} · ${plural(run.groups.length, "groups")}` : rows;
}

/** Copy as CSV: the columns as written, raw values, CRLF lines as RFC 4180 has them; a cell or column name a spreadsheet
 * would run as a formula is written as text, as the table editor's To CSV writes it (security audit 0.8.0, L8-26). */
export function toCsv(run: QueryRun): string {
  const lines: readonly (readonly string[])[] = [run.columns, ...run.rows.map((r) => r.cells.map(rawText))];
  return lines.map((l) => l.map((cell) => field(cell, ",")).join(",") + "\r\n").join("");
}

const mdText = (cell: Cell, locale?: string): string => {
  if (cell.t === "link") {
    const target = inVault(cell.path).replace(/\.md$/, "");
    return cell.display ? `[[${target}|${cell.display}]]` : `[[${target}]]`;
  }
  if (cell.t === "file") return `[[${inVault(cell.path)}]]`;
  if (cell.t === "list") return cell.v.map((c) => mdText(c, locale)).join(", ");
  return cellText(cell, locale);
};
const mdField = (s: string) => s.replaceAll("|", "\\|").replace(/\r?\n/g, " ");

/** Copy as Markdown table: what the table shows, links as wikilinks, so it reads the same pasted into a note. */
export function toMarkdown(run: QueryRun, locale?: string): string {
  const row = (fields: readonly string[]) => `| ${fields.map(mdField).join(" | ")} |\n`;
  return row(run.columns) + row(run.columns.map(() => "---")) + run.rows.map((r) => row(r.cells.map((c) => mdText(c, locale)))).join("");
}
