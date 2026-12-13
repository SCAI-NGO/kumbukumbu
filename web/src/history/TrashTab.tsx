// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { errorText } from "../api/error-text";
import { usePurgeTrash, useRestoreNote, useTrash, type TrashEntry } from "../api/history";
import { useLevel } from "../api/notes";
import { usePasswordWindowOpen } from "../api/publications";
import { crumbOf, fileKindOf, folderOf, isAttachment, isMarker, titleOf, viewUrl, type LightboxState } from "../api/paths";
import ConfirmTyped from "../components/ConfirmTyped";
import { fileIcon } from "../components/fileKindIcon";
import { FormError } from "../components/form";
import { formatLocale } from "../i18n/i18n";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { sizeText } from "../components/Sheet";
import { ago } from "../note/AgentBanner";
import { useOpenNote } from "../shell/openInPane";
import { useStepUp } from "../twoFactor/stepUp";
import { isSourceFolderPath } from "../vaults/sourceFolders";

const smallButton =
  "min-h-11 flex-none rounded-[10px] border border-line px-3 text-sm font-medium text-accent-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";
const dangerGhost =
  "min-h-11 flex-none rounded-[10px] border border-danger/50 px-3 text-sm font-medium text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-accent";

/** A removed folder is named as the folder ("Drafts/", its name as it is) and placed by its parent; anything else by its file. */
const nameOf = (path: string) => (isMarker(path) ? `${folderOf(path).slice(folderOf(path).lastIndexOf("/") + 1)}/` : titleOf(path));
const placeOf = (path: string) => crumbOf(isMarker(path) ? folderOf(path) : path);
/** A removed folder holds what went with it (UX package spec §2): restored and deleted with it. */
const filesText = (t: TFunction, n: number) => t("history.trash.files", { count: n, n: n.toLocaleString(formatLocale()) });

/**
 * The History hub's Trash tab (UX package spec §4), in place of the trash's own sheet: the vault's removed notes, files
 * and folders as rows, newest first, each with who removed it and when it goes for good. Restore is each row's button;
 * deleting one for good, the owner's alone (WebDAV design §3.11), is a quiet icon with its confirmation, and "Empty
 * trash…" the red ghost button at the top. One restored leaves the list and is offered to open.
 */
export default function TrashTab() {
  const { t } = useTranslation();
  const vault = useParams().vault!;
  const trash = useTrash(vault);
  const restore = useRestoreNote();
  const navigate = useNavigate();
  const openNote = useOpenNote();
  const [restored, setRestored] = useState<string[]>([]);
  // Unknown until the vault list is in, and so not the owner's yet: nothing is offered before.
  const owner = useLevel(vault) === "owner";
  // What the confirmation is about: one entry, or "all" for the whole trash.
  const [purging, setPurging] = useState<TrashEntry | "all" | null>(null);
  const days = trash.data?.retentionDays ?? 30;
  // An article's pictures go to the trash and come back with it: its row stands for them, as in the gallery.
  const entries = (trash.data?.notes ?? []).filter((entry) => !isSourceFolderPath(entry.path));
  const open = (path: string) => {
    if (isAttachment(path)) navigate(viewUrl(path), { state: { paths: [path] } satisfies LightboxState });
    else openNote(path);
  };

  const items: DataItem[] = entries.map((entry, i) => {
    const name = nameOf(entry.path);
    const size = isMarker(entry.path) ? (entry.files ? `${filesText(t, Number(entry.files))} · ${sizeText(Number(entry.size))}` : "") : sizeText(Number(entry.size));
    return {
      id: `${i}-${entry.path}-${entry.version}`,
      icon: fileIcon(entry.path, fileKindOf(entry.path)),
      title: name,
      meta: [
        placeOf(entry.path),
        t("history.trash.removed", { ago: ago(entry.deletedAt), by: entry.deletedBy }),
        size,
        t("history.trash.goneForGood", { ago: ago(entry.expiresAt, Date.now(), true) }),
      ]
        .filter(Boolean)
        .join(" · "),
      searchText: entry.path,
      primaryAction: {
        label: t("history.trash.restore"),
        outline: true,
        disabled: restore.isPending,
        onSelect: () =>
          restore.mutate({ path: entry.path, version: entry.version }, { onSuccess: () => setRestored((r) => [entry.path, ...r.filter((p) => p !== entry.path)]) }),
      },
      ...(owner ? { removal: { label: t("history.trash.deleteOne", { name }), consequence: "", dialog: true, run: () => setPurging(entry) } } : {}),
    };
  });

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text-body">{t("history.trash.lead", { count: days, n: days.toLocaleString(formatLocale()) })}</p>
      {restored.length > 0 && (
        <ul aria-label={t("history.trash.restored")} className="flex flex-col gap-1.5">
          {restored.map((path) => (
            <li key={path} className="flex items-center gap-2 rounded-[12px] border border-accent bg-surface-2 px-3.5 py-2">
              <p role="status" className="min-w-0 flex-1 text-sm text-text">
                <Trans i18nKey="history.trash.restoredTo" values={{ name: nameOf(path), place: placeOf(path) }} components={{ name: <span className="font-medium" /> }} />
              </p>
              {!isMarker(path) && (
                <button type="button" onClick={() => open(path)} className={smallButton}>
                  {t("common.open")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {trash.isPending && <p className="text-sm text-muted">{t("history.trash.loading")}</p>}
      {trash.isError && <FormError>{errorText(trash.error)}</FormError>}
      {restore.isError && <FormError>{errorText(restore.error)}</FormError>}
      {trash.data && (
        <ListView
          title={t("history.tabs.trash")}
          things={t("history.trash.things")}
          items={items}
          empty={t("history.trash.empty")}
          action={
            owner &&
            entries.length > 0 && (
              <button type="button" onClick={() => setPurging("all")} className={dangerGhost}>
                {t("history.trash.emptyButton")}
              </button>
            )
          }
        />
      )}
      {purging && trash.data && <PurgeDialog vault={vault} entry={purging === "all" ? null : purging} count={entries.length} onClose={() => setPurging(null)} />}
    </div>
  );
}

/**
 * Confirms deleting `entry` for good, or with null the whole trash (`count` entries): with the password, or without it
 * while the password window is open, as publishing does. A note's entry carries its history, which goes with it.
 */
function PurgeDialog({ vault, entry, count, onClose }: { vault: string; entry: TrashEntry | null; count: number; onClose(): void }) {
  const { t } = useTranslation();
  const passwordWindow = usePasswordWindowOpen();
  const asks = passwordWindow.known && !passwordWindow.open;
  // Read through the closure when the request is made, so the mutation cache never holds it.
  const stepUp = useStepUp();
  const purge = usePurgeTrash(vault, () => (asks ? stepUp.body : null));
  return (
    <ConfirmTyped
      title={entry ? t("history.trash.deleteQuestion", { name: nameOf(entry.path) }) : t("history.trash.emptyQuestion", { vault })}
      text={entry ? t("history.trash.deleteText") : t("history.trash.emptyText", { count, n: count.toLocaleString(formatLocale()) })}
      action={entry ? t("history.trash.deletePermanently") : t("history.trash.emptyAction")}
      pending={!passwordWindow.known || purge.isPending}
      error={purge.isError ? errorText(purge.error) : null}
      onConfirm={() => purge.mutate(entry ? [entry] : undefined, { onSuccess: onClose })}
      onClose={onClose}
      {...(asks ? { stepUp } : {})}
    />
  );
}
