// SPDX-License-Identifier: AGPL-3.0-or-later
import { namesOf } from "./momentNames";

/**
 * Dates in plain words for link completion (ADR 0121): `@today`, `@tomorrow`, `@yesterday`, a weekday (its next
 * occurrence) and `@+3d`, in the interface's language and in English, written as the day note's link `[[2026-12-08]]`.
 * A fixed set of words, no free phrases: what is offered can be read off this file.
 */

/** Today, tomorrow and yesterday in each language of the interface, days from today. */
const relative: Record<string, [string, number][]> = {
  en: [["today", 0], ["tomorrow", 1], ["yesterday", -1]],
  de: [["heute", 0], ["morgen", 1], ["gestern", -1]],
  fr: [["aujourd'hui", 0], ["demain", 1], ["hier", -1]],
  es: [["hoy", 0], ["mañana", 1], ["ayer", -1]],
  it: [["oggi", 0], ["domani", 1], ["ieri", -1]],
  uk: [["сьогодні", 0], ["завтра", 1], ["вчора", -1]],
  bg: [["днес", 0], ["утре", 1], ["вчера", -1]],
  ja: [["今日", 0], ["明日", 1], ["昨日", -1]],
  pt: [["hoje", 0], ["amanhã", 1], ["ontem", -1]],
  ko: [["오늘", 0], ["내일", 1], ["어제", -1]],
  zh: [["今天", 0], ["明天", 1], ["昨天", -1]],
  sw: [["leo", 0], ["kesho", 1], ["jana", -1]],
};

/** Days ahead as typed: `+3d`, also while typing (`+3`); at most 999. */
const AHEAD = /^\+(\d{1,3})d?$/;

/** Lower case, without accents and apostrophes, so `manana` finds `mañana` and `aujourdhui` `aujourd'hui`. */
const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’ʼ]/g, "")
    .toLowerCase();

/** `2026-12-07`: the local day of `date`, as a day note is named. */
export function isoDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const plus = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** A date the list offers: the word it was found by, and the day note's name. */
export type DateOption = { word: string; iso: string; days: number };

/**
 * The dates `query` (what follows `@`) names, best first: today, tomorrow and yesterday, then weekdays nearest first,
 * each date once. Words of `language` come before English ones; an empty query names none.
 */
export function dateOptions(query: string, today: Date, language: string): DateOption[] {
  const typed = plain(query.trim());
  if (!typed) return [];
  const ahead = AHEAD.exec(typed);
  if (ahead) {
    const days = Number(ahead[1]);
    return [{ word: `+${days}d`, iso: isoDay(plus(today, days)), days }];
  }
  const main = language.split("-")[0];
  const languages = main === "en" || !(main in relative) ? ["en"] : [main, "en"];
  const found: DateOption[] = [];
  const add = (word: string, days: number) => {
    const iso = isoDay(plus(today, days));
    if (plain(word).startsWith(typed) && !found.some((o) => o.iso === iso)) found.push({ word, iso, days });
  };
  for (const lang of languages) for (const [word, days] of relative[lang]) add(word, days);
  // The next occurrence: tomorrow at the soonest, a week ahead on the day itself.
  const weekdays = languages.flatMap((lang) =>
    namesOf(lang).weekdays.map((word, day) => ({ word: lang === "ja" ? word : word.toLowerCase(), days: ((day - today.getDay() + 6) % 7) + 1, lang })),
  );
  for (const lang of languages) {
    for (const { word, days } of weekdays.filter((w) => w.lang === lang).sort((a, b) => a.days - b.days)) add(word, days);
  }
  return found;
}

/**
 * The edit that writes the day note's link in place of `@word` (and the rest of the word after the caret), or of a
 * whole `[[@word]]`.
 */
export function completeDate(value: string, caret: number, at: { start: number; wiki: boolean }, iso: string) {
  let end = caret + /^[^\s\]|#]*/.exec(value.slice(caret))![0].length;
  if (at.wiki && value.startsWith("]]", end)) end += 2;
  const text = `[[${iso}]]`;
  return { start: at.start, end, text, selStart: at.start + text.length, selEnd: at.start + text.length };
}
