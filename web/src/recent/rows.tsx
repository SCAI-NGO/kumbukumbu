// SPDX-License-Identifier: AGPL-3.0-or-later
import { writerText } from "../api/activity";
import { fileKindOfEntry } from "../api/notes";
import { viewUrl, type LightboxState } from "../api/paths";
import { fileKindIcon } from "../components/fileKindIcon";
import type { DataItem } from "../components/list/items";
import { filterChipClass } from "../components/list/ListView";
import type { FlagName } from "../flags/api";
import FlagIcon from "../flags/FlagIcon";
import FlagSwatches from "../flags/FlagSwatches";
import { ago } from "../note/AgentBanner";
import type { RecentItem } from "./api";

const DAY = 24 * 60 * 60_000;

/**
 * The time header a change falls under (UX package spec §7): Today and Yesterday by the calendar, then the last week
 * and the last month counted back from now, then Older.
 */
export function timeGroup(writtenAt: string, now = new Date()): string {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const at = new Date(writtenAt).getTime();
  if (at >= midnight) return "Today";
  if (at >= midnight - DAY) return "Yesterday";
  if (at >= now.getTime() - 7 * DAY) return "Last week";
  if (at >= now.getTime() - 30 * DAY) return "Last month";
  return "Older";
}

/**
 * The changes as rows under their time headers: icon, title (its flag beside it), where it lies, who wrote it last and
 * when; with `vaultChip`, the vault as a chip on the right. Open shows a note as the note, a file in the lightbox,
 * which pages through the files listed; `go` takes the window's place.
 */
export function changeItems(rows: readonly RecentItem[], { href, go, vaultChip }: { href(path: string): string; go(to: string, state?: LightboxState): void; vaultChip: boolean }): DataItem[] {
  const attachments = rows.filter((i) => fileKindOfEntry(i) !== "note").map((i) => i.path);
  const now = new Date();
  return rows.map((item) => {
    const kind = fileKindOfEntry(item);
    return {
      id: item.path,
      icon: fileKindIcon[kind],
      title: item.title,
      meta: `${item.folder} · ${writerText(item)} · ${ago(item.writtenAt)}`,
      group: timeGroup(item.writtenAt, now),
      badge:
        item.flag || vaultChip ? (
          <span className="flex flex-none items-center gap-2">
            <FlagIcon flag={item.flag} size={14} />
            {vaultChip && <span className="rounded-full border border-line px-2 py-0.5 text-[0.75rem] text-text-body">{item.vault}</span>}
          </span>
        ) : undefined,
      primaryAction: { label: "Open", onSelect: () => (kind === "note" ? go(href(item.path)) : go(viewUrl(item.path), { paths: attachments })) },
    };
  });
}

/** The flag filter of Recent changes and History's Changes (spec §7): the swatch row, a second click lets go; Clear while one is chosen. */
export function FlagFilterRow({ flag, onFlag }: { flag: FlagName | null; onFlag(flag: FlagName | null): void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <FlagSwatches value={flag} onPick={onFlag} clears label="Find by flag" />
      {flag && (
        <button type="button" onClick={() => onFlag(null)} className={filterChipClass}>
          Clear
        </button>
      )}
    </div>
  );
}
