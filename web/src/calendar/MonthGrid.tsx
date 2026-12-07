// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import type { WeekView } from "./api";
import { monthId, monthTitle, partsOf, weekdayName } from "./dates";
import { dayLevelOf, dayShade, dayWord } from "./dayLevels";
import { useDays } from "./preferences";

/**
 * The small month grid behind Show grid (spec §7.4): which weekday a date is, whether something is on. A plain table,
 * a week-number column, days off shaded and lighter days lightly, the days with entries marked (a dot, and in words),
 * today marked; the days of other months left blank. No arrow-key grid logic: the list is its full equivalent.
 */
export default function MonthGrid({ month, weeks, today, onDay }: { month: string; weeks: WeekView[]; today: string; onDay(day: string): void }) {
  const { t } = useTranslation();
  const days = useDays();
  return (
    <table className="w-full max-w-md table-fixed border-collapse text-center text-sm">
      <caption className="pb-1 text-left text-sm font-bold text-text">{monthTitle(`${month}-01`)}</caption>
      <thead>
        <tr className="text-xs text-muted">
          <th scope="col" className="w-9 py-1 font-medium">
            <span aria-hidden>{t("calendar.monthGrid.weekShort")}</span>
            <span className="sr-only">{t("calendar.monthGrid.week")}</span>
          </th>
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <th key={d} scope="col" className="py-1 font-medium">
              {weekdayName(d, "short")}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((w) => (
          <tr key={w.monday}>
            <th scope="row" className="font-mono text-xs font-normal text-dim">
              {w.week}
            </th>
            {w.days.map((d) => {
              const has = d.entries.length > 0;
              const level = dayLevelOf(days, d.day);
              const word = dayWord(level);
              return (
                <td key={d.day} className={`p-0.5 ${dayShade[level]}`}>
                  {monthId(d.day) === month && (
                    <button
                      type="button"
                      aria-current={d.day === today ? "date" : undefined}
                      // Named in one string: a browser puts a space before each hidden part's comma.
                      aria-label={`${partsOf(d.day).day}${word ? `, ${word}` : ""}${has ? `, ${t("calendar.monthGrid.hasEntries")}` : ""}`}
                      onClick={() => onDay(d.day)}
                      className={`relative flex min-h-12 w-full items-center justify-center rounded-[8px] font-mono focus-visible:outline-2 focus-visible:outline-accent ${
                        d.day === today ? "bg-accent font-bold text-on-accent" : "text-text hover:bg-surface"
                      }`}
                    >
                      {partsOf(d.day).day}
                      {word && <span className="sr-only">, {word}</span>}
                      {has && (
                        <>
                          <span aria-hidden className="absolute bottom-1.5 size-1.5 rounded-full bg-current" />
                          <span className="sr-only">, {t("calendar.monthGrid.hasEntries")}</span>
                        </>
                      )}
                    </button>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
