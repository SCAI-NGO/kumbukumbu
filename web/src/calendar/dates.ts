// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatLocale, i18n } from "../i18n/i18n";

// A day is "YYYY-MM-DD" as the server sends it, and stays a date: never read as a Date in the local zone, where
// midnight may not exist or fall on the day before. The arithmetic below is on UTC dates made from its parts.

type Parts = { year: number; month: number; day: number };

export function partsOf(day: string): Parts {
  const [year, month, date] = day.slice(0, 10).split("-").map(Number);
  return { year, month, day: date };
}

const utc = ({ year, month, day }: Parts) => new Date(Date.UTC(year, month - 1, day));
const dayOf = (date: Date) =>
  `${String(date.getUTCFullYear()).padStart(4, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;

// The names of months and weekdays in the interface's language, from Intl; the words around them from the language's keys.
const formats = new Map<string, Intl.DateTimeFormat>();
function formatOf(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${formatLocale()} ${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) formats.set(key, (format = new Intl.DateTimeFormat(formatLocale(), { ...options, timeZone: "UTC" })));
  return format;
}
const nameOf = (date: Date, options: Intl.DateTimeFormatOptions) => formatOf(options).format(date);

const monthWord = (month: number, width: "long" | "short" = "long") => nameOf(new Date(Date.UTC(2000, month - 1, 1)), { month: width });

/**
 * A month as it reads beside a day, which some languages put in another case: Ukrainian "7 грудня", where the month
 * alone is "грудень". Taken from a date with its day; where that part is no word (Japanese "12" of "12月7日"), the
 * month alone. Short names stay as they are: they read the same beside a day in the app's languages.
 */
function monthBesideDay(month: number): string {
  const part = formatOf({ day: "numeric", month: "long" }).formatToParts(new Date(Date.UTC(2000, month - 1, 1))).find((p) => p.type === "month")!.value;
  return /\p{L}/u.test(part) ? part : monthWord(month);
}
const weekdayWord = (day: string, width: "long" | "short" = "long") => nameOf(utc(partsOf(day)), { weekday: width });

/** A weekday's name, 1 for Monday to 7 for Sunday (ISO): "Monday", "Mon". */
export const weekdayName = (isoDay: number, width: "long" | "short" = "long") => weekdayWord(addDays("2024-01-01", isoDay - 1), width);

/** "Week 46". */
export const weekTitle = (week: number) => i18n.t("calendar.dates.week", { week });

export const addDays = (day: string, days: number) => {
  const date = utc(partsOf(day));
  date.setUTCDate(date.getUTCDate() + days);
  return dayOf(date);
};

/** 0 for Sunday to 6 for Saturday, as `Date.getDay`. */
const weekdayOf = (day: string) => utc(partsOf(day)).getUTCDay();

/** 1 for Monday to 7 for Sunday (ISO). */
export const isoWeekday = (day: string) => ((weekdayOf(day) + 6) % 7) + 1;

/** The ISO week a day falls in: the week of its Thursday, which also gives the week's year. */
export function weekOf(day: string): { year: number; week: number } {
  const thursday = utc(partsOf(addDays(day, 3 - ((weekdayOf(day) + 6) % 7))));
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 / 7) + 1;
  return { year, week };
}

/** "2026-W46", as the calendar's address and the server take a week. */
export const weekId = ({ year, week }: { year: number; week: number }) => `${year}-W${String(week).padStart(2, "0")}`;

/** "2026-11", as the calendar's address and the server take a month. */
export const monthId = (day: string) => day.slice(0, 7);

/** "Week 46 · 9–15 November 2026"; across months "26 October – 1 November 2026", across years with both years. */
export function formatWeekTitle(week: { week: number; monday: string }): string {
  const first = partsOf(week.monday);
  const last = partsOf(addDays(week.monday, 6));
  const range =
    first.year !== last.year
      ? i18n.t("calendar.dates.rangeAcrossYears", { firstDay: first.day, firstMonth: monthBesideDay(first.month), firstYear: first.year, lastDay: last.day, lastMonth: monthBesideDay(last.month), lastYear: last.year })
      : first.month !== last.month
        ? i18n.t("calendar.dates.rangeAcrossMonths", { firstDay: first.day, firstMonth: monthBesideDay(first.month), lastDay: last.day, lastMonth: monthBesideDay(last.month), year: last.year })
        : i18n.t("calendar.dates.range", { first: first.day, last: last.day, month: monthBesideDay(last.month), year: last.year });
  return i18n.t("calendar.dates.weekTitle", { week: week.week, range });
}

/** "Week 46 · 9–15 Nov", as a month's weeks are headed; across months "Week 44 · 26 Oct – 1 Nov". */
export function shortWeekTitle(week: { week: number; monday: string }): string {
  const first = partsOf(week.monday);
  const last = partsOf(addDays(week.monday, 6));
  const range =
    first.month === last.month
      ? i18n.t("calendar.dates.shortRange", { first: first.day, last: last.day, month: monthWord(last.month, "short") })
      : i18n.t("calendar.dates.shortRangeAcrossMonths", { firstDay: first.day, firstMonth: monthWord(first.month, "short"), lastDay: last.day, lastMonth: monthWord(last.month, "short") });
  return i18n.t("calendar.dates.weekTitle", { week: week.week, range });
}

/** True for Saturday and Sunday. */
export const weekend = (day: string) => weekdayOf(day) % 6 === 0;

/** "November 2026"; a title, so it starts with a capital where the language writes its months small ("Грудень 2026"). */
export function monthTitle(day: string): string {
  const { year, month } = partsOf(day);
  const title = i18n.t("calendar.dates.monthTitle", { month: monthWord(month), year });
  return title.charAt(0).toLocaleUpperCase(formatLocale()) + title.slice(1);
}

/** "November", for `2026-11`. */
export const monthName = (month: string) => monthWord(Number(month.slice(5, 7)));

/** "Thursday, 12 November". */
export function dayHeading(day: string): string {
  const { month, day: date } = partsOf(day);
  return i18n.t("calendar.dates.dayHeading", { weekday: weekdayWord(day), day: date, month: monthBesideDay(month) });
}

/** "Thu"; the weekday as the short day has it. */
export const shortWeekday = (day: string) => weekdayWord(day, "short");

/** "Thu 12"; with `month`, "Thu 12 Nov". */
export function shortDay(day: string, month = false): string {
  const parts = partsOf(day);
  return month
    ? i18n.t("calendar.dates.shortDayAndMonth", { weekday: shortWeekday(day), day: parts.day, month: monthWord(parts.month, "short") })
    : i18n.t("calendar.dates.shortDay", { weekday: shortWeekday(day), day: parts.day });
}

/** What a screen reader says for a day's heading: "Thursday, 12 November, 3 entries, 1 overdue". */
export function dayLabel(day: string, entries: readonly { state: string }[]): string {
  const count = entries.length === 0 ? i18n.t("calendar.dates.noEntries") : i18n.t("calendar.dates.entries", { count: entries.length, n: entries.length.toLocaleString(formatLocale()) });
  const overdue = entries.filter((e) => e.state === "overdue").length;
  return overdue > 0
    ? i18n.t("calendar.dates.dayLabelOverdue", { day: dayHeading(day), entries: count, overdue: overdue.toLocaleString(formatLocale()) })
    : i18n.t("calendar.dates.dayLabel", { day: dayHeading(day), entries: count });
}

/** "16 Dec"; with `long`, "16 December". */
export function dayAndMonth(day: string, long = false): string {
  const { month, day: date } = partsOf(day);
  return i18n.t("calendar.dates.dayAndMonth", { day: date, month: long ? monthBesideDay(month) : monthWord(month, "short") });
}
