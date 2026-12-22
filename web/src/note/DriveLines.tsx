// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { HttpError } from "../api/client";
import { driveErrorText, useDriveSettings } from "../api/drives";
import type { VaultView } from "../api/notes";
import { secondaryButtonClass } from "../components/form";
import { driveItems, isDriveText, showDriveDialog, useDriveWrites } from "../drives/files";
import { NEEDS_CONNECTION, useOffline } from "../offline/mode";
import { ago } from "./AgentBanner";

const actionClass = "min-h-11 rounded-[8px] px-2.5 text-[0.875rem] text-accent-text hover:bg-surface-2 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";

/** The host of a drive's address, as she typed it when she added the drive; null while unknown. */
const hostOf = (address: string | undefined) => {
  if (!address) return null;
  try {
    return new URL(address).host;
  } catch {
    return null;
  }
};

/**
 * Above a drive's file (WebDAV drives design §6.1): where it was read from and when, and what can be done with it: Edit,
 * Earlier versions and Delete where Kumbu² may change files there (writing to drives design §9), else a "Read-only" pill
 * in the drive's colour. `readAt`: when the read answered; `marked`: a read-only mark holds the file.
 */
export function DriveBar({ vault, path, marked, readAt }: { vault: VaultView; path: string; marked: boolean; readAt: number }) {
  const { t } = useTranslation();
  const host = hostOf(useDriveSettings(vault.name).data?.address) ?? vault.name;
  const writes = useDriveWrites(vault) && !marked;
  const offline = useOffline();
  return (
    <div role="status" className="flex min-h-11 flex-none flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface px-4 py-1.5 text-[0.8125rem] text-muted">
      <span className="min-w-0 flex-1">{t("note.drive.readLive", { host, when: ago(new Date(readAt).toISOString()) })}</span>
      {writes ? (
        <span className="flex flex-none flex-wrap gap-x-1">
          {driveItems(path, true).map((item) => (
            <button key={item.id} type="button" disabled={offline} title={offline ? NEEDS_CONNECTION : undefined} onClick={item.onSelect} className={actionClass}>
              {item.label}
            </button>
          ))}
        </span>
      ) : (
        <span className="flex-none rounded-full border border-current px-2 text-[0.6875rem] leading-[1.5] text-kind-drive">{t("note.drive.pill")}</span>
      )}
    </div>
  );
}

/** Below a drive's file that Kumbu² doesn't change: why, and the way to its switch where that is hers to turn. */
export function DriveReadOnlyLine({ vault, path, marked }: { vault: VaultView; path: string; marked: boolean }) {
  const { t } = useTranslation();
  const writing = useDriveSettings(vault.name).data?.writing;
  const writes = useDriveWrites(vault);
  // The mark says itself whose it is, in the note's banner.
  if (!writing || marked || (writes && isDriveText(path))) return null;
  const off = writing.available && !writing.allowed;
  return (
    <p className="mt-6 border-t border-line pt-3 text-[0.8125rem] text-muted print:hidden">
      {writes ? t("note.drive.onlyMarkdown") : off ? (writing.failed ?? t("note.drive.off")) : t("note.drive.adminOff")}{" "}
      {off && (
        <button type="button" onClick={() => showDriveDialog({ kind: "settings", vault: vault.name })} className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
          {t("drives.settings.open")}
        </button>
      )}
    </p>
  );
}

/**
 * Whether a drive's file didn't come because its server failed (out of reach, too slow, any other answer): the API's 502,
 * which a second try may mend. A file gone from the server (404) is said as any missing note is, masking and all.
 */
export const driveUnreachable = (err: unknown) => err instanceof HttpError && err.status === 502;

/** A drive's file that didn't come: the server's sentence (its server out of reach says what still works), and Try again. */
export function DriveReadFailed({ error, onRetry, retrying }: { error: unknown; onRetry(): void; retrying: boolean }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="mt-4 flex flex-col items-start gap-3">
      <p className="text-text-body">{driveErrorText(error)}</p>
      <button type="button" onClick={onRetry} disabled={retrying} className={secondaryButtonClass}>
        {t("common.tryAgain")}
      </button>
    </div>
  );
}
