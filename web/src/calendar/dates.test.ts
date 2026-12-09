// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { i18n, loadLanguage } from "../i18n/i18n";
import { addDays, dayAndMonth, dayHeading, dayLabel, formatWeekTitle, monthName, monthTitle, shortWeekTitle, weekend, weekId, weekOf } from "./dates";

describe("calendar dates", () => {
  it("titles a week within one month", () => {
    expect(formatWeekTitle({ week: 46, monday: "2026-11-09" })).toBe("Week 46 · 9–15 November 2026");
  });

  it("names a month", () => {
    expect(monthName("2026-10")).toBe("October");
    expect(monthName("2026-12")).toBe("December");
  });

  it("heads a month's weeks short", () => {
    expect(shortWeekTitle({ week: 46, monday: "2026-11-09" })).toBe("Week 46 · 9–15 Nov");
    expect(shortWeekTitle({ week: 44, monday: "2026-10-26" })).toBe("Week 44 · 26 Oct – 1 Nov");
    expect(shortWeekTitle({ week: 1, monday: "2025-12-29" })).toBe("Week 1 · 29 Dec – 4 Jan");
  });

  it("knows the weekend", () => {
    expect(["2026-11-13", "2026-11-14", "2026-11-15", "2026-11-16"].map(weekend)).toEqual([false, true, true, false]);
  });

  it("titles a week across two months", () => {
    expect(formatWeekTitle({ week: 44, monday: "2026-10-26" })).toBe("Week 44 · 26 October – 1 November 2026");
  });

  it("titles a week across two years", () => {
    expect(formatWeekTitle({ week: 1, monday: "2025-12-29" })).toBe("Week 1 · 29 December 2025 – 4 January 2026");
  });

  it("names a day as a heading", () => {
    expect(dayHeading("2026-11-12")).toBe("Thursday, 12 November");
    expect(dayHeading("2026-03-29")).toBe("Sunday, 29 March");
  });

  it("reads a day out with its entries and how many are overdue", () => {
    const e = (state: string) => ({ state });
    expect(dayLabel("2026-11-12", [e("overdue"), e("upcoming"), e("notYet")])).toBe("Thursday, 12 November, 3 entries, 1 overdue");
    expect(dayLabel("2026-11-12", [e("ongoing")])).toBe("Thursday, 12 November, 1 entry");
    expect(dayLabel("2026-11-12", [])).toBe("Thursday, 12 November, no entries");
  });

  it("counts days and ISO weeks from the date's parts, whatever the local zone", () => {
    expect(addDays("2026-11-09", -7)).toBe("2026-11-02");
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(addDays("2026-03-28", 1)).toBe("2026-03-29");
    expect(weekOf("2026-11-12")).toEqual({ year: 2026, week: 46 });
    expect(weekOf("2025-12-29")).toEqual({ year: 2026, week: 1 });
    expect(weekOf("2027-01-03")).toEqual({ year: 2026, week: 53 });
    expect(weekId(weekOf("2026-01-05"))).toBe("2026-W02");
  });

  describe("in another language", () => {
    beforeAll(() => Promise.all((["uk", "de", "bg", "ja"] as const).map(loadLanguage)));
    afterEach(() => i18n.changeLanguage("en"));

    it("puts a month beside a day in the case the language wants there, and leaves a month alone as it is", async () => {
      await i18n.changeLanguage("uk");
      expect(formatWeekTitle({ week: 50, monday: "2026-12-07" })).toBe("Тиждень 50 · 7–13 грудня 2026");
      expect(dayHeading("2026-12-07")).toMatch(/^понеділок, 7 грудня$/);
      expect(dayAndMonth("2026-12-16", true)).toContain("16 грудня");
      expect(monthTitle("2026-12-01")).toBe("Грудень 2026");
      expect(monthName("2026-12")).toBe("грудень");
    });

    it("starts a month's title with a capital where the language writes its months small", async () => {
      await i18n.changeLanguage("bg");
      expect(monthTitle("2026-12-01")).toBe("Декември 2026 г.");
      await i18n.changeLanguage("ja");
      expect(monthTitle("2026-12-01")).toBe("2026年12月");
    });

    it("changes nothing where the month reads the same beside a day", async () => {
      await i18n.changeLanguage("de");
      const german = [formatWeekTitle({ week: 50, monday: "2026-12-07" }), dayHeading("2026-12-07"), dayAndMonth("2026-12-16", true), monthTitle("2026-12-01")];
      await i18n.changeLanguage("bg");
      const bulgarian = [formatWeekTitle({ week: 50, monday: "2026-12-07" }), dayHeading("2026-12-07")];
      await i18n.changeLanguage("ja");
      const japanese = [formatWeekTitle({ week: 50, monday: "2026-12-07" }), dayHeading("2026-12-07")];
      expect({ german, bulgarian, japanese }).toMatchInlineSnapshot(`
        {
          "bulgarian": [
            "Седмица 50 · 7–13 декември 2026 г.",
            "понеделник, 7 декември",
          ],
          "german": [
            "KW 50 · 7.–13. Dezember 2026",
            "Montag, 7. Dezember",
            "16. Dezember",
            "Dezember 2026",
          ],
          "japanese": [
            "第50週 · 2026年12月7日～13日",
            "12月7日 月曜日",
          ],
        }
      `);
    });
  });
});
