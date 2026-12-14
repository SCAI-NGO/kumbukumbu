// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { HttpError } from "../api/client";
import { driveErrorText, useDriveSettings } from "../api/drives";
import { secondaryButtonClass } from "../components/form";
import { ago } from "./AgentBanner";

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
 * Above a drive's file (WebDAV drives design §6.1): where it was read from and when, and the "Preview · read-only" pill
 * in the drive's colour. `readAt`: when the read answered.
 */
export function DriveBar({ vault, readAt }: { vault: string; readAt: number }) {
  const { t } = useTranslation();
  const host = hostOf(useDriveSettings(vault).data?.address) ?? vault;
  return (
    <p role="status" className="flex min-h-11 flex-none flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface px-4 py-1.5 text-[0.8125rem] text-muted">
      <span className="min-w-0 flex-1">{t("note.drive.readLive", { host, when: ago(new Date(readAt).toISOString()) })}</span>
      <span className="flex-none rounded-full border border-current px-2 text-[0.6875rem] leading-[1.5] text-kind-drive">{t("note.drive.pill")}</span>
    </p>
  );
}

/** Below a drive's file: why there is nothing to write here, and where to write about it instead. */
export function DriveReadOnlyLine() {
  const { t } = useTranslation();
  return <p className="mt-6 border-t border-line pt-3 text-[0.8125rem] text-muted print:hidden">{t("note.drive.readOnly")}</p>;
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
