// SPDX-License-Identifier: AGPL-3.0-or-later
import { timeText } from "../components/Sheet";
import { formatLocale, i18n } from "../i18n/i18n";

/** A credential's day, as the access lists show it: "1 Oct 2026". */
export const date = (iso: string) => new Intl.DateTimeFormat(formatLocale(), { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));

/** Whether a credential's expiry has come; never for one that doesn't expire. */
export const isExpired = (item: { expiresAt: string | null }) => item.expiresAt !== null && new Date(item.expiresAt).getTime() <= Date.now();

/** A key or share that opens nothing any more: revoked, or past its expiry. */
export const isOver = (item: { revokedAt: string | null; expiresAt: string | null }) => item.revokedAt !== null || isExpired(item);

/** "Created 1 Oct 2026 · last used …" or "· never used": how an access row's meta starts. */
export const usedText = (item: { createdAt: string; lastUsedAt: string | null }) =>
  item.lastUsedAt
    ? i18n.t("routes.dates.used", { created: date(item.createdAt), used: timeText(item.lastUsedAt) })
    : i18n.t("routes.dates.neverUsed", { created: date(item.createdAt) });

/** "expires …", "expired …" or "doesn't expire"; "revoked …" once revoked, when the expiry no longer matters. */
export function endText(item: { revokedAt: string | null; expiresAt: string | null }) {
  if (item.revokedAt !== null) return i18n.t("routes.dates.revoked", { date: date(item.revokedAt) });
  if (!item.expiresAt) return i18n.t("routes.dates.noExpiry");
  return i18n.t(isExpired(item) ? "routes.dates.expired" : "routes.dates.expires", { date: date(item.expiresAt) });
}
