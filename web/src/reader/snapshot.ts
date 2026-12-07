// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatLocale, i18n } from "../i18n/i18n";

/** "Snapshot of 5 Nov 2026, 14:32", in the reader's own time zone (or `timeZone`): nothing of the owner's is sent. Called while rendering. */
export function snapshotText(iso: string, timeZone?: string): string {
  const when = new Intl.DateTimeFormat(formatLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(iso));
  return i18n.t("reader.snapshot", { when });
}

/** "21:40", in the reader's own time zone (or `timeZone`). */
export function untilText(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(formatLocale(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));
}
