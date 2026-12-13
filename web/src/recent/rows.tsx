// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { writerText } from "../api/activity";
import { fileKindOfEntry } from "../api/notes";
import { viewUrl, type LightboxState } from "../api/paths";
import { fileIcon } from "../components/fileKindIcon";
import type { DataItem } from "../components/list/items";
import { filterChipClass } from "../components/list/ListView";
import SourceMark from "../external/SourceMark";
import type { FlagName } from "../flags/api";
import FlagIcon from "../flags/FlagIcon";
import FlagSwatches from "../flags/FlagSwatches";
import { i18n } from "../i18n/i18n";
import { ago } from "../note/AgentBanner";
import type { RecentItem } from "./api";

const DAY = 24 * 60 * 60_000;

/**
 * The time header a change falls under (UX package spec §7): Today and Yesterday by the calendar, then the last week
 * and the last month counted back from now, then Older; in the interface's language, as it is called while rendering.
 */
export function timeGroup(writtenAt: string, now = new Date()): string {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const at = new Date(writtenAt).getTime();
  const t = i18n.t;
  if (at >= midnight) return t("recent.groups.today");
  if (at >= midnight - DAY) return t("recent.groups.yesterday");
  if (at >= now.getTime() - 7 * DAY) return t("recent.groups.lastWeek");
  if (at >= now.getTime() - 30 * DAY) return t("recent.groups.lastMonth");
  return t("recent.groups.older");
}

/**
 * The changes as rows under their time headers: icon, title (an article's W and its flag beside it), where it lies, who
 * wrote it last and when; with `vaultChip`, the vault as a chip on the right. Open shows a note as the note, a file in
 * the lightbox, which pages through the files listed; `go` takes the window's place.
 */
export function changeItems(
  rows: readonly RecentItem[],
  { href, go, vaultChip, t }: { href(path: string): string; go(to: string, state?: LightboxState): void; vaultChip: boolean; t: TFunction },
): DataItem[] {
  const attachments = rows.filter((i) => fileKindOfEntry(i) !== "note").map((i) => i.path);
  const now = new Date();
  return rows.map((item) => {
    const kind = fileKindOfEntry(item);
    return {
      id: item.path,
      icon: fileIcon(item.path, kind),
      title: item.title,
      meta: `${item.folder} · ${writerText(item)} · ${ago(item.writtenAt)}`,
      group: timeGroup(item.writtenAt, now),
      badge:
        item.external || item.flag || vaultChip ? (
          <span className="flex flex-none items-center gap-2">
            {item.external && <SourceMark type={item.external} />}
            <FlagIcon flag={item.flag} size={14} />
            {vaultChip && <span className="rounded-full border border-line px-2 py-0.5 text-[0.75rem] text-text-body">{item.vault}</span>}
          </span>
        ) : undefined,
      primaryAction: { label: t("common.open"), onSelect: () => (kind === "note" ? go(href(item.path)) : go(viewUrl(item.path), { paths: attachments })) },
    };
  });
}

/** The flag filter of Recent changes and History's Changes (spec §7): the swatch row, a second click lets go; Clear while one is chosen. */
export function FlagFilterRow({ flag, onFlag }: { flag: FlagName | null; onFlag(flag: FlagName | null): void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <FlagSwatches value={flag} onPick={onFlag} clears label={t("recent.findByFlag")} />
      {flag && (
        <button type="button" onClick={() => onFlag(null)} className={filterChipClass}>
          {t("recent.clear")}
        </button>
      )}
    </div>
  );
}
