// SPDX-License-Identifier: AGPL-3.0-or-later
import { DoorOpen, KeyRound, Lock, LogOut, ShieldAlert, Sparkles, UserCheck, UserCog, UserMinus, UserPlus, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { useVaultEvents } from "../api/sharing";
import { FormError } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView, { filterChipClass } from "../components/list/ListView";
import { timeText } from "../components/Sheet";
import { timeGroup } from "../recent/rows";

/** One icon per kind of event (spec §0.7); any other kind, one the server adds later, the last. */
const icons: Record<string, LucideIcon> = {
  "invitation-accepted": UserPlus,
  "invitation-confirmed": UserCheck,
  "role-changed": UserCog,
  "membership-revoked": UserMinus,
  "membership-left": LogOut,
  "rekey-finished": KeyRound,
  "provider-changed": Sparkles,
  "closing-started": DoorOpen,
  "owner-inactive": Lock,
};

/**
 * The access events of the vaults the session shows (UX package spec §11.6), newest first under time headers: as a
 * member, her role changes, her removal, her leaving and the vault's own news; as an owner, who came in, whose role she
 * changed, who was removed or left. With `vault`, that vault's alone (the History hub's Access tab, §4), without its
 * name on every row; without, every vault's, with a chip per vault to narrow it.
 */
export function AccessList({ vault }: { vault?: string }) {
  const { t } = useTranslation();
  const events = useVaultEvents();
  const [only, setOnly] = useState<string | null>(null);
  const all = events.data ?? [];
  const mine = vault === undefined ? all : all.filter((e) => e.vault === vault);
  // A vault she no longer has is named by none: no chip, as none would name it.
  const vaults = [...new Set(mine.flatMap((e) => (e.vault ? [e.vault] : [])))].sort((a, b) => a.localeCompare(b));
  const chosen = only !== null && vaults.includes(only) ? only : null;
  const now = new Date();
  const items = mine
    .filter((e) => chosen === null || e.vault === chosen)
    .map(
      (e, i): DataItem => ({
        id: `${i}-${e.at}`,
        icon: icons[e.kind] ?? ShieldAlert,
        title: e.text,
        // The server sends no vault once she has none: it was removed from her or she left it.
        meta: [vault === undefined ? (e.vault ?? t("me.access.noLongerShared")) : null, timeText(e.at)].filter(Boolean).join(" · "),
        group: timeGroup(e.at, now),
      }),
    );
  return (
    <div className="flex flex-col gap-3">
      {/* A chip only where choosing it leaves something out (spec §0.12). */}
      {vault === undefined && vaults.length > 1 && (
        <div role="group" aria-label={t("me.access.vaults")} className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={chosen === null} onClick={() => setOnly(null)} className={filterChipClass}>
            {t("me.access.allVaults")}
          </button>
          {vaults.map((v) => (
            <button key={v} type="button" aria-pressed={chosen === v} onClick={() => setOnly(chosen === v ? null : v)} className={filterChipClass}>
              {v}
            </button>
          ))}
        </div>
      )}
      {events.isError && <FormError>{errorText(events.error)}</FormError>}
      <ListView
        title={vault === undefined ? t("me.access.titleAll") : t("me.access.title")}
        things={t("me.access.things")}
        items={items}
        empty={!events.data ? "" : vault === undefined ? t("me.access.emptyAll") : t("me.access.empty", { vault })}
      />
    </div>
  );
}

/** `/me/access-history`, a tab of the Me window. */
export default function AccessHistory() {
  return <AccessList />;
}
