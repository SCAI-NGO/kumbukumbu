// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatLocale, i18n } from "../../i18n/i18n";

const pausedFor = ["budget", "provider", "model", "untold", "restarted", "signed-out", "fault"] as const;
const failedFor = ["unreadable", "gone", "not-for-ai", "refused"] as const;

/** Why the reading of a PDF is paused or failed, in a sentence; `until`: the day a new budget starts. Null while it goes on. */
export function documentReason(state: string, reason: string | null | undefined, until: string | null | undefined): string | null {
  if (state === "failed") return i18n.t(`ai.documents.page.failedFor.${failedFor.find((r) => r === reason) ?? "refused"}`);
  if (state !== "paused") return null;
  const why = pausedFor.find((r) => r === reason) ?? "fault";
  if (why !== "budget" || !until) return i18n.t(`ai.documents.page.pausedFor.${why}`);
  const date = new Date(`${until.slice(0, 10)}T00:00`).toLocaleDateString(formatLocale(), { day: "numeric", month: "long" });
  return i18n.t("ai.documents.page.pausedFor.budgetUntil", { date });
}
