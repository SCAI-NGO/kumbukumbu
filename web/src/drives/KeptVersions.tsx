// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { HttpError } from "../api/client";
import { driveErrorText } from "../api/drives";
import { errorText } from "../api/error-text";
import { inVault, vaultOf } from "../api/paths";
import { storageText } from "../api/storage";
import { dangerGhostButtonClass, FormError, narrowInputClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { timeText } from "../components/Sheet";
import ExportConfirm from "../data/ExportConfirm";
import { download } from "../data/exportUrl";
import { useDialog } from "../hooks/useDialog";
import {
  dateText, deleteDriveVersion, deleteDriveVersions, driveRecordUrl, driveVersionsZipUrl, driveVersionUrl, nameOf, restoreDriveVersion, setDriveDays, useDriveFile, useDriveRecord,
  useDriveVersions, useRefreshDrive, type DriveVersion, type DriveWrite,
} from "./files";

const minDays = 30;
const maxDays = 90;

/** Whether an entry or version is of the file, or the drive, this was opened for. A server may spell a name in another Unicode form. */
const shownFor = (path: string | undefined, vault: string | undefined) => (v: { vault: string | null; path: string }) =>
  path ? v.vault === vaultOf(path) && v.path.normalize("NFC") === `/${inVault(path)}`.normalize("NFC") : vault === undefined || v.vault === vault;

/**
 * What Kumbu² kept of files it changed or deleted on her drives, and the record of what it did there (writing to drives
 * design §7 to §9): of one file (`path`), of one drive (`vault`), or of all, removed drives among them. Versions can be
 * restored where they were, downloaded and deleted before their time; how long new ones are kept, and deleting all of them, is with all of them.
 */
export default function KeptVersions({ path, vault, onClose }: { path?: string; vault?: string; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [view, setView] = useState<"versions" | "record">("versions");
  const dialog = useDialog<HTMLDivElement>(onClose);
  const all = !path && !vault;
  const [zipping, setZipping] = useState(false);
  const title = path ? t("drives.files.versions.of", { name: nameOf(path) }) : vault ? t("drives.files.versions.of", { name: vault }) : t("drives.files.versions.title");
  if (zipping) return <ExportConfirm title={t("drives.files.versions.zipTitle")} href={driveVersionsZipUrl(vault)} onClose={() => setZipping(false)} />;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-start sm:px-4 sm:py-12">
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={id} className="flex max-h-full w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-5 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[14px]">
        <h2 id={id} className="text-lg font-bold break-words text-text">
          {title}
        </h2>
        <div role="group" aria-label={title} className="flex gap-1 rounded-[12px] border border-line p-1">
          {(["versions", "record"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`min-h-11 flex-1 rounded-[10px] px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent ${view === v ? "bg-accent text-on-accent" : "text-text-body"}`}>
              {t(v === "versions" ? "drives.files.versions.tab" : "drives.files.record.tab")}
            </button>
          ))}
        </div>
        {view === "versions" ? <Versions shows={shownFor(path, vault)} all={all} onZip={path ? undefined : () => setZipping(true)} /> : <Record shows={shownFor(path, vault)} all={all} />}
        <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} self-end`}>
          {t("common.close")}
        </button>
      </div>
    </div>,
    document.body,
  );
}

function Versions({ shows, all, onZip }: { shows(v: DriveVersion): boolean; all: boolean; onZip?(): void }) {
  const { t } = useTranslation();
  const kept = useDriveVersions();
  const refresh = useRefreshDrive();
  const [asking, setAsking] = useState(false);
  const removeAll = useMutation({ mutationFn: deleteDriveVersions, onSettled: () => refresh(), onSuccess: () => setAsking(false) });
  if (kept.isError) return <FormError>{errorText(kept.error)}</FormError>;
  if (!kept.data) return <p className="text-muted">{t("drives.files.reading")}</p>;
  const versions = kept.data.versions.filter(shows);
  const size = versions.reduce((sum, v) => sum + Number(v.size), 0);
  return (
    <>
      <p className="text-text-body">{t("drives.files.versions.lead", { days: kept.data.days })}</p>
      {all && <Days key={kept.data.days} days={Number(kept.data.days)} />}
      {versions.length === 0 ? (
        <p className="text-muted">{t("drives.files.versions.none")}</p>
      ) : (
        <>
          <p className="text-[0.875rem] text-muted">{t("drives.files.versions.total", { n: versions.length, size: storageText(size) })}</p>
          {onZip && (
            <button type="button" onClick={onZip} className={`${secondaryButtonClass} self-start`}>
              {t("drives.files.versions.zip")}
            </button>
          )}
          <ul className="flex flex-col gap-2">
            {versions.map((v) => (
              <Version key={v.id} version={v} />
            ))}
          </ul>
        </>
      )}
      {removeAll.data && Number(removeAll.data.left) > 0 && <p role="status" className="text-text-body">{t("drives.files.versions.left", { n: Number(removeAll.data.left) })}</p>}
      {removeAll.isError && <FormError>{errorText(removeAll.error)}</FormError>}
      {all && versions.length > 0 && (
        <Ask
          label={t("drives.files.versions.deleteAll")}
          question={t("drives.files.versions.askAll")}
          asking={asking}
          pending={removeAll.isPending}
          onAsk={setAsking}
          onYes={() => removeAll.mutate()}
        />
      )}
    </>
  );
}

/** A deletion nothing brings back: its button asks in place, and Cancel is what the focus is on. */
function Ask({ label, name, question, asking, pending, onAsk, onYes }: { label: string; name?: string; question: string; asking: boolean; pending: boolean; onAsk(on: boolean): void; onYes(): void }) {
  const { t } = useTranslation();
  if (!asking)
    return (
      <button type="button" aria-label={name} onClick={() => onAsk(true)} className={`${dangerGhostButtonClass} self-start`}>
        {label}
      </button>
    );
  return (
    <div role="group" aria-label={question} className="flex w-full flex-wrap items-center gap-2.5">
      <p className="basis-full text-text">{question}</p>
      <button type="button" autoFocus onClick={() => onAsk(false)} className={secondaryButtonClass}>
        {t("common.cancel")}
      </button>
      <button type="button" disabled={pending} onClick={onYes} className={dangerGhostButtonClass}>
        {label}
      </button>
    </div>
  );
}

function Version({ version: v }: { version: DriveVersion }) {
  const { t } = useTranslation();
  const refresh = useRefreshDrive();
  const [asking, setAsking] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const remove = useMutation({ mutationFn: () => deleteDriveVersion(v.id), onSettled: () => refresh() });
  const name = nameOf(v.path);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] border border-line px-3 py-2.5">
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-medium [overflow-wrap:anywhere] text-text">{name}</p>
        <p className="text-[0.8125rem] [overflow-wrap:anywhere] text-muted">{v.vault ? `${v.vault}${v.path}` : t("drives.files.versions.removed", { drive: v.driveName, path: v.path })}</p>
        <p className="text-[0.8125rem] text-text-body">{t("drives.files.versions.line", { at: timeText(v.at), size: storageText(Number(v.size)), until: dateText(v.expiresAt) })}</p>
      </div>
      <button type="button" aria-label={t("drives.files.versions.downloadOf", { name, at: timeText(v.at) })} onClick={() => download(driveVersionUrl(v.id))} className={secondaryButtonClass}>
        {t("drives.files.versions.download")}
      </button>
      {v.vault && !restoring && (
        <button type="button" aria-label={t("drives.files.versions.restoreOf", { name, at: timeText(v.at) })} onClick={() => setRestoring(true)} className={secondaryButtonClass}>
          {t("drives.files.versions.restore")}
        </button>
      )}
      {v.vault && restoring && <Restore version={v} drive={v.vault} onCancel={() => setRestoring(false)} />}
      {v.deletable && (
        <Ask
          label={t("drives.files.versions.delete")}
          name={t("drives.files.versions.deleteOf", { name, at: timeText(v.at) })}
          question={t("drives.files.versions.ask")}
          asking={asking}
          pending={remove.isPending}
          onAsk={setAsking}
          onYes={() => remove.mutate()}
        />
      )}
      {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
    </li>
  );
}

/**
 * Asks in place, once the server said what is there now: the file that would be replaced, which is kept first, or none,
 * so the version comes back as a new file. What a restore doesn't bring back is said before it.
 */
function Restore({ version: v, drive, onCancel }: { version: DriveVersion; drive: string; onCancel(): void }) {
  const { t } = useTranslation();
  const refresh = useRefreshDrive();
  const name = nameOf(v.path);
  const file = useDriveFile(`/${drive}${v.path}`);
  const gone = file.error instanceof HttpError && file.error.code === "gone";
  const restore = useMutation({ mutationFn: (etag: string | null) => restoreDriveVersion(v.id, etag), onSettled: () => refresh(drive) });
  const etag = gone ? null : file.data?.etag;
  const question = gone
    ? t("drives.files.versions.restoreNew", { name, drive })
    : !file.data
      ? null
      : !/\.(md|py)$/i.test(name)
        ? t("drives.files.versions.otherType", { drive })
        : file.data.etag
          ? t("drives.files.versions.restoreOver", { name, drive, date: dateText(file.data.keptUntil) })
          : t("drives.files.delete.cannotKeep");
  const possible = gone || (!!etag && /\.(md|py)$/i.test(name));
  if (restore.isSuccess)
    return (
      <p role="status" className="basis-full text-text">
        {t("drives.files.versions.restored", { name, drive })}
      </p>
    );
  return (
    <div role="group" aria-label={t("drives.files.versions.restoreOf", { name, at: timeText(v.at) })} className="flex w-full flex-wrap items-center gap-2.5">
      {file.isPending && <p className="basis-full text-muted">{t("drives.files.reading")}</p>}
      {file.isError && !gone && <FormError>{driveErrorText(file.error)}</FormError>}
      {question && !restore.isError && <p className="basis-full text-text">{question}</p>}
      {possible && !restore.isError && <p className="basis-full text-[0.875rem] text-text-body">{t("drives.files.versions.restoreNote")}</p>}
      {restore.isError && <FormError>{driveErrorText(restore.error)}</FormError>}
      <button type="button" autoFocus disabled={restore.isPending} onClick={onCancel} className={secondaryButtonClass}>
        {t(possible && !restore.isError ? "common.cancel" : "common.close")}
      </button>
      {possible && !restore.isError && (
        <button type="button" disabled={restore.isPending} onClick={() => restore.mutate(etag ?? null)} className={`${primaryButtonClass} w-auto`}>
          {t(restore.isPending ? "drives.files.versions.restoring" : "drives.files.versions.restore")}
        </button>
      )}
    </div>
  );
}

function Days({ days }: { days: number }) {
  const { t } = useTranslation();
  const id = useId();
  const refresh = useRefreshDrive();
  const [value, setValue] = useState(String(days));
  const save = useMutation({ mutationFn: setDriveDays, onSuccess: () => refresh() });
  const wanted = Number(value);
  const valid = Number.isInteger(wanted) && wanted >= minDays && wanted <= maxDays;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (valid && wanted !== days) save.mutate(wanted);
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-3">
      <label htmlFor={id} className="min-w-0 flex-1 basis-48 text-text">
        {t("drives.files.versions.days", { min: minDays, max: maxDays })}
      </label>
      <input id={id} type="number" min={minDays} max={maxDays} value={value} onChange={(e) => setValue(e.target.value)} className={narrowInputClass} />
      <button type="submit" disabled={!valid || wanted === days || save.isPending} className={secondaryButtonClass}>
        {t("common.save")}
      </button>
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
    </form>
  );
}

const actions = { create: "drives.files.record.create", replace: "drives.files.record.replace", delete: "drives.files.record.delete", restore: "drives.files.record.restore" } as const;

function Record({ shows, all }: { shows(w: DriveWrite): boolean; all: boolean }) {
  const { t } = useTranslation();
  const record = useDriveRecord(true);
  if (record.isError) return <FormError>{errorText(record.error)}</FormError>;
  if (!record.data) return <p className="text-muted">{t("drives.files.reading")}</p>;
  const writes = record.data.pages.flat().filter(shows);
  return (
    <>
      <p className="text-text-body">{t("drives.files.record.lead")}</p>
      {all && writes.length > 0 && (
        <button type="button" onClick={() => download(driveRecordUrl)} className={`${secondaryButtonClass} self-start`}>
          {t("drives.files.record.csv")}
        </button>
      )}
      {writes.length === 0 && !record.hasNextPage && <p className="text-muted">{t("drives.files.record.none")}</p>}
      <ul className="flex flex-col gap-2">
        {writes.map((w) => (
          <li key={w.id} className="rounded-[10px] border border-line px-3 py-2.5">
            <p className="[overflow-wrap:anywhere] text-text">
              <span className="font-medium">{w.action in actions ? t(actions[w.action as keyof typeof actions]) : w.action}</span> {w.vault ?? w.driveName}
              {w.path}
            </p>
            <p className="text-[0.8125rem] text-muted">
              {[
                timeText(w.at),
                w.outcome === "unreadable" ? t("drives.files.record.unreadable") : w.agent ? (w.approvedBy ? t("drives.files.record.approved", { agent: w.agent, person: w.approvedBy }) : w.agent) : t("drives.files.record.you"),
                w.outcome === "unknown" ? t("drives.files.record.unknown") : w.outcome === "not-written" ? t("drives.files.record.notWritten") : null,
                w.version && !w.keptUntil ? t("drives.files.record.gone") : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </li>
        ))}
      </ul>
      {record.hasNextPage && (
        <button type="button" disabled={record.isFetchingNextPage} onClick={() => void record.fetchNextPage()} className={`${secondaryButtonClass} self-start`}>
          {t("drives.files.record.older")}
        </button>
      )}
    </>
  );
}
