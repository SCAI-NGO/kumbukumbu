// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { completeDate, dateOptions, isoDay } from "./dateShortcuts";
import { linkQuery } from "./linkCompletion";

// Monday, 7 December 2026.
const today = new Date(2026, 11, 7, 21, 30);
const dates = (query: string, language = "en") => dateOptions(query, today, language).map((o) => `${o.word}=${o.iso}`);

describe("dateOptions", () => {
  it("offers today, tomorrow and yesterday by a prefix of the word", () => {
    expect(dates("tod")).toEqual(["today=2026-12-07"]);
    expect(dates("tom")).toEqual(["tomorrow=2026-12-08"]);
    expect(dates("y")).toEqual(["yesterday=2026-12-06"]);
    expect(dates("t")).toEqual(["today=2026-12-07", "tomorrow=2026-12-08", "thursday=2026-12-10"]);
  });

  it("takes a weekday as its next occurrence, a week ahead on the day itself", () => {
    expect(dates("friday")).toEqual(["friday=2026-12-11"]);
    expect(dates("mon")).toEqual(["monday=2026-12-14"]);
    expect(dates("sun")).toEqual(["sunday=2026-12-13"]);
  });

  it("counts days ahead with +3d, and + alone or without the d", () => {
    expect(dates("+3d")).toEqual(["+3d=2026-12-10"]);
    expect(dates("+3")).toEqual(["+3d=2026-12-10"]);
    expect(dates("+30d")).toEqual(["+30d=2027-01-06"]);
    expect(dates("+")).toEqual([]);
    expect(dates("+3x")).toEqual([]);
    expect(dates("+1000d")).toEqual([]);
  });

  it("understands the interface's language beside English, ignoring case and accents", () => {
    expect(dates("heu", "de")).toEqual(["heute=2026-12-07"]);
    expect(dates("Morgen", "de")).toEqual(["morgen=2026-12-08"]);
    expect(dates("freitag", "de")).toEqual(["freitag=2026-12-11"]);
    expect(dates("tod", "de")).toEqual(["today=2026-12-07"]);
    expect(dates("manana", "es")).toEqual(["mañana=2026-12-08"]);
    expect(dates("aujourd", "fr")).toEqual(["aujourd'hui=2026-12-07"]);
    expect(dates("aujourdhui", "fr")).toEqual(["aujourd'hui=2026-12-07"]);
    expect(dates("domani", "it")).toEqual(["domani=2026-12-08"]);
    expect(dates("завтра", "uk")).toEqual(["завтра=2026-12-08"]);
    expect(dates("пʼятниця", "uk")).toEqual(["пʼятниця=2026-12-11"]);
    expect(dates("утре", "bg")).toEqual(["утре=2026-12-08"]);
    expect(dates("明日", "ja")).toEqual(["明日=2026-12-08"]);
    expect(dates("金", "ja")).toEqual(["金曜日=2026-12-11"]);
    expect(dates("amanha", "pt-BR")).toEqual(["amanhã=2026-12-08"]);
    expect(dates("sexta", "pt-BR")).toEqual(["sexta-feira=2026-12-11"]);
    expect(dates("내일", "ko")).toEqual(["내일=2026-12-08"]);
    expect(dates("금", "ko")).toEqual(["금요일=2026-12-11"]);
    expect(dates("明天", "zh-TW")).toEqual(["明天=2026-12-08"]);
    expect(dates("星期五", "zh-TW")).toEqual(["星期五=2026-12-11"]);
    expect(dates("kesho", "sw")).toEqual(["kesho=2026-12-08"]);
    expect(dates("ijumaa", "sw")).toEqual(["ijumaa=2026-12-11"]);
  });

  it("offers nothing for an empty or unknown word, and no other language's words", () => {
    expect(dates("")).toEqual([]);
    expect(dates("heute")).toEqual([]);
    expect(dates("alias")).toEqual([]);
  });

  it("lists a date once, the word that names it first, weekdays nearest first", () => {
    expect(dates("m", "de")).toEqual(["morgen=2026-12-08", "mittwoch=2026-12-09", "montag=2026-12-14"]);
  });
});

describe("isoDay", () => {
  it("writes the device's local day", () => {
    expect(isoDay(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

describe("linkQuery for dates", () => {
  const at = (text: string) => linkQuery(text.replace("|", ""), text.indexOf("|"));

  it("finds @word at the start of a word", () => {
    expect(at("Call Anna @tom|")).toEqual({ kind: "date", start: 10, query: "tom", wiki: false });
    expect(at("@|")).toEqual({ kind: "date", start: 0, query: "", wiki: false });
    expect(at("(@+3|")).toEqual({ kind: "date", start: 1, query: "+3", wiki: false });
  });

  it("finds [[@word as a day note's link", () => {
    expect(at("See [[@fri|")).toEqual({ kind: "date", start: 4, query: "fri", wiki: true });
  });

  it("ignores an address, a finished word and code", () => {
    expect(at("chris@exa|")).toBeNull();
    expect(at("@today and|")).toBeNull();
    expect(at("`@tod|`")).toBeNull();
    expect(at("```\n@tod|")).toBeNull();
  });
});

describe("completeDate", () => {
  it("replaces @word, and the rest of the word after the caret, with the day note's link", () => {
    const value = "Call @tom then";
    expect(completeDate(value, 9, { start: 5, wiki: false }, "2026-12-08")).toEqual({ start: 5, end: 9, text: "[[2026-12-08]]", selStart: 19, selEnd: 19 });
    expect(completeDate("@tomo", 3, { start: 0, wiki: false }, "2026-12-08").end).toBe(5);
  });

  it("replaces a [[@word]] whole", () => {
    expect(completeDate("[[@fri]] x", 6, { start: 0, wiki: true }, "2026-12-11")).toEqual({ start: 0, end: 8, text: "[[2026-12-11]]", selStart: 14, selEnd: 14 });
  });
});
