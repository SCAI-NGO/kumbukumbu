// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation } from "@tanstack/react-query";
import { useId } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { driveErrorText, useDriveSettings } from "../api/drives";
import { vaultOf } from "../api/paths";
import { storageText } from "../api/storage";
import { timeText } from "../components/Sheet";
import { dangerButtonClass, FormError, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { dateText, deleteDriveFile, nameOf, serverPage, useDriveFile, useRefreshDrive } from "./files";

/**
 * Deleting a drive's file (writing to drives design §9): the file as its server has it now, and until when a copy is kept.
 * What can't be kept isn't deleted here, and the way there is the server's own page.
 */
export default function DeleteDriveFile({ path, onClose }: { path: string; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const drive = vaultOf(path);
  const name = nameOf(path);
  const file = useDriveFile(path);
  const page = serverPage(useDriveSettings(drive).data?.address);
  const refresh = useRefreshDrive();
  const remove = useMutation({ mutationFn: (etag: string) => deleteDriveFile(path, etag), onSettled: () => refresh(drive) });
  const close = () => !remove.isPending && onClose();
  const dialog = useDialog<HTMLDivElement>(close);
  const etag = file.data?.etag;
  const elsewhere = (
    <p className="text-text-body">
      {t("drives.files.delete.onServer")}{" "}
      {page && (
        <a href={page} target="_blank" rel="noopener noreferrer" className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
          {t("drives.files.delete.openServer")}
        </a>
      )}
    </p>
  );

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-4 sm:items-center">
      <div ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby={id} className="flex max-h-full w-full max-w-md flex-col gap-3 overflow-y-auto rounded-[14px] border border-line bg-surface p-5">
        <h2 id={id} className="text-lg font-bold break-words text-text">
          {t("drives.files.delete.title", { name, drive })}
        </h2>
        {file.isPending && <p className="text-muted">{t("drives.files.reading")}</p>}
        {file.isError && <FormError>{driveErrorText(file.error)}</FormError>}
        {file.data && !remove.isSuccess && (
          <>
            <p className="text-[0.875rem] text-muted">
              {[storageText(Number(file.data.size)), file.data.modified && timeText(file.data.modified)].filter(Boolean).join(" · ")}
            </p>
            {etag ? (
              <p className="text-text-body">{t("drives.files.delete.kept", { drive, date: dateText(file.data.keptUntil) })}</p>
            ) : (
              <>
                <p className="text-text-body">{t("drives.files.delete.cannotKeep")}</p>
                {elsewhere}
              </>
            )}
          </>
        )}
        {remove.isSuccess && file.data && (
          <p role="status" className="text-text">
            {t("drives.files.delete.done", { name, date: dateText(file.data.keptUntil) })}
          </p>
        )}
        {remove.isError && (
          <>
            <FormError>{driveErrorText(remove.error)}</FormError>
            {elsewhere}
          </>
        )}
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={close} disabled={remove.isPending} className={`${secondaryButtonClass} flex-1`}>
            {t(remove.isSuccess || remove.isError || (file.data && !etag) || file.isError ? "common.close" : "common.cancel")}
          </button>
          {etag && !remove.isSuccess && !remove.isError && (
            <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(etag)} className={`${dangerButtonClass} flex-1`}>
              {t(remove.isPending ? "drives.files.delete.deleting" : "drives.files.delete.confirm")}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
