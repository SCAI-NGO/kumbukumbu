// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EntryView } from "./api";
import { addDays, isoWeekday, shortDay } from "./dates";

/** What's on's day sections (UX package spec §11.12), in their order; beyond this week's Sunday is Later. */
export const AGENDA = ["Overdue", "Today", "Tomorrow", "Later this week", "Later"] as const;
export type AgendaGroup = (typeof AGENDA)[number];

/** The day an entry stands on in the agenda: its first day, or today for one that began before. */
const dayOf = (entry: EntryView, today: string) => (entry.firstDay > today ? entry.firstDay : today);

export function agendaGroup(entry: EntryView, today: string): AgendaGroup {
  if (entry.state === "overdue") return "Overdue";
  const day = dayOf(entry, today);
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  return day <= addDays(today, 7 - isoWeekday(today)) ? "Later this week" : "Later";
}

/**
 * The row's time column: today and tomorrow the clock or "all day" (one that began on an earlier day is all day here);
 * later this week the weekday before it ("Sat 09:30"), later still the day too ("Fri 20 14:00"); overdue the day it was due.
 */
export function timeLabel(entry: EntryView, today: string): string {
  const group = agendaGroup(entry, today);
  if (group === "Overdue") return shortDay(entry.firstDay, true);
  const day = dayOf(entry, today);
  const time = day === entry.firstDay ? entry.time : null;
  if (group === "Today" || group === "Tomorrow") return time ?? "all day";
  const weekday = group === "Later this week" ? shortDay(day).split(" ")[0] : shortDay(day);
  return time ? `${weekday} ${time}` : weekday;
}

// Red is left out: in the agenda it says overdue.
const bars = ["bg-flag-blue", "bg-flag-green", "bg-flag-purple", "bg-flag-yellow"];

/** A vault's colour, the same on every visit and device: from its name, never from where it falls in a list. */
export function vaultBar(vault: string): string {
  let hash = 0;
  for (const c of vault) hash = (hash * 31 + c.codePointAt(0)!) >>> 0;
  return bars[hash % bars.length];
}

/** "Work / Projects · #kumbu #work/report": the vault, the note's folder, its tags. */
export function agendaMeta(entry: EntryView): string {
  const folders = entry.path.split("/").slice(2, -1);
  const where = [entry.vault, ...(folders.length ? [folders.join("/")] : [])].join(" / ");
  const tags = entry.tags ?? [];
  return tags.length ? `${where} · ${tags.map((t) => `#${t}`).join(" ")}` : where;
}
