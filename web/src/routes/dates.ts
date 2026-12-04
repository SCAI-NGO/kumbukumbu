// SPDX-License-Identifier: AGPL-3.0-or-later
import { timeText } from "../components/Sheet";

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** A credential's day, as the access lists show it: "1 Oct 2026". */
export const date = (iso: string) => day.format(new Date(iso));

/** Whether a credential's expiry has come; never for one that doesn't expire. */
export const isExpired = (item: { expiresAt: string | null }) => item.expiresAt !== null && new Date(item.expiresAt).getTime() <= Date.now();

/** A key or share that opens nothing any more: revoked, or past its expiry. */
export const isOver = (item: { revokedAt: string | null; expiresAt: string | null }) => item.revokedAt !== null || isExpired(item);

/** "Created 1 Oct 2026 · last used …" or "· never used": how an access row's meta starts. */
export const usedText = (item: { createdAt: string; lastUsedAt: string | null }) =>
  `Created ${date(item.createdAt)} · ${item.lastUsedAt ? `last used ${timeText(item.lastUsedAt)}` : "never used"}`;

/** "expires …", "expired …" or "doesn't expire"; "revoked …" once revoked, when the expiry no longer matters. */
export function endText(item: { revokedAt: string | null; expiresAt: string | null }) {
  if (item.revokedAt !== null) return `revoked ${date(item.revokedAt)}`;
  if (!item.expiresAt) return "doesn't expire";
  return `${isExpired(item) ? "expired" : "expires"} ${date(item.expiresAt)}`;
}
