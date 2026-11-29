// SPDX-License-Identifier: AGPL-3.0-or-later
import { inVault, titleOf } from "../api/paths";
import type { Cell, QueryRun } from "./contract";

const UNITS: [string, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
  ["second", 1000],
];
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** A duration in words, its two largest units: "3 days 4 hours", "1 minute 30 seconds". */
export function durationWords(ms: number): string {
  const sign = ms < 0 ? "−" : "";
  let rest = Math.abs(ms);
  if (rest === 0) return "0 seconds";
  if (rest < 1000) return `${sign}${plural(Math.round(rest), "millisecond")}`;
  const parts: string[] = [];
  for (const [unit, size] of UNITS) {
    const n = Math.floor(rest / size);
    if (n > 0 || parts.length > 0) {
      if (n > 0) parts.push(plural(n, unit));
      rest -= n * size;
      if (parts.length === 2 || (parts.length > 0 && n === 0)) break;
    }
  }
  return sign + parts.join(" ");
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
      return durationWords(cell.ms);
    case "list":
      return cell.v.map((c) => cellText(c, locale)).join(", ");
    case "object":
      return `{${cell.v.map(([k, c]) => `${k}: ${cellText(c, locale)}`).join(", ")}}`;
    case "link":
      return linkName(cell);
    case "file":
      return titleOf(cell.path);
    case "error":
      return `Error: ${cell.message}`;
  }
}

/** A cell for a spreadsheet: raw values (ISO dates, plain numbers), so they stay values there. */
function rawText(cell: Cell): string {
  switch (cell.t) {
    case "checkbox":
      return cell.v ? "true" : "false";
    case "number":
      return String(cell.v);
    case "date":
      return cell.v;
    case "duration":
      return String(cell.ms);
    case "list":
      return cell.v.map(rawText).join(", ");
    case "object":
      return `{${cell.v.map(([k, c]) => `${k}: ${rawText(c)}`).join(", ")}}`;
    default:
      return cellText(cell);
  }
}

/** "12 rows", "10 of 12", "11 rows · 5 groups" (F1); `shown` where the screen cuts what the run gave. */
export function countText(run: QueryRun, shown = run.rows.length): string {
  const rows = shown < run.total ? `${shown} of ${run.total}` : plural(run.total, "row");
  return run.groups ? `${rows} · ${plural(run.groups.length, "group")}` : rows;
}

const csvField = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

/** Copy as CSV: the columns as written, raw values, CRLF lines as RFC 4180 has them. */
export function toCsv(run: QueryRun): string {
  const lines = [run.columns, ...run.rows.map((r) => r.cells.map(rawText))];
  return lines.map((l) => l.map(csvField).join(",") + "\r\n").join("");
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
  const row = (fields: string[]) => `| ${fields.map(mdField).join(" | ")} |\n`;
  return row(run.columns) + row(run.columns.map(() => "---")) + run.rows.map((r) => row(r.cells.map((c) => mdText(c, locale)))).join("");
}
