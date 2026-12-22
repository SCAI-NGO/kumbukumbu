// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { useDriveSettings } from "../api/drives";
import { formatLocale } from "../i18n/i18n";

/**
 * Above a drive's tree (WebDAV drives design §4.4, §5, §6.1): how far the index of its picks has come ("Indexing 312 of
 * 1,204"), that it stopped at her storage limit or this month's budget, that the server refused the password, and each picked folder the
 * server no longer has. Nothing while all is well.
 */
export default function DriveStatus({ vault }: { vault: string }) {
  const { t } = useTranslation();
  const drive = useDriveSettings(vault).data;
  if (!drive) return null;
  const n = (v: number | string) => Number(v).toLocaleString(formatLocale());
  const lines = [
    ...(drive.indexing ? [t("shell.treeDrawer.drive.indexing", { done: n(drive.indexing.done), total: n(drive.indexing.total) })] : []),
    ...(drive.status === "out-of-space" ? [t("shell.treeDrawer.drive.outOfSpace")] : []),
    ...(drive.status === "paused" ? [t("shell.treeDrawer.drive.paused")] : []),
    ...(drive.status === "unauthorised" ? [t("shell.treeDrawer.drive.unauthorised")] : []),
    ...drive.missing.map((folder) => t("drives.settings.missing", { folder })),
  ];
  if (lines.length === 0) return null;
  return (
    <div role="status" className="flex flex-col gap-1 px-2.5 pb-2 text-[0.8125rem] text-muted">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}
