// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { errorText } from "../api/error-text";
import { usePurgeTrash, useRestoreNote, useTrash, type TrashEntry } from "../api/history";
import { useLevel } from "../api/notes";
import { usePasswordWindowOpen } from "../api/publications";
import { crumbOf, fileKindOf, folderOf, isAttachment, isMarker, titleOf, viewUrl, type LightboxState } from "../api/paths";
import ConfirmTyped from "../components/ConfirmTyped";
import { fileKindIcon } from "../components/fileKindIcon";
import { FormError } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { sizeText } from "../components/Sheet";
import { ago } from "../note/AgentBanner";
import { useOpenNote } from "../shell/openInPane";

const smallButton =
  "min-h-11 flex-none rounded-[10px] border border-line px-3 text-sm font-medium text-accent-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";
const dangerGhost =
  "min-h-11 flex-none rounded-[10px] border border-danger/50 px-3 text-sm font-medium text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-accent";

/** A removed folder is named as the folder ("Drafts/", its name as it is) and placed by its parent; anything else by its file. */
const nameOf = (path: string) => (isMarker(path) ? `${folderOf(path).slice(folderOf(path).lastIndexOf("/") + 1)}/` : titleOf(path));
const placeOf = (path: string) => crumbOf(isMarker(path) ? folderOf(path) : path);
/** A removed folder holds what went with it (UX package spec §2): restored and deleted with it. */
const filesText = (n: number) => (n === 1 ? "1 file" : `${n} files`);

/**
 * The History hub's Trash tab (UX package spec §4), in place of the trash's own sheet: the vault's removed notes, files
 * and folders as rows, newest first, each with who removed it and when it goes for good. Restore is each row's button;
 * deleting one for good, the owner's alone (WebDAV design §3.11), is a quiet icon with its confirmation, and "Empty
 * trash…" the red ghost button at the top. One restored leaves the list and is offered to open.
 */
export default function TrashTab() {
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
  const entries = trash.data?.notes ?? [];
  const open = (path: string) => {
    if (isAttachment(path)) navigate(viewUrl(path), { state: { paths: [path] } satisfies LightboxState });
    else openNote(path);
  };

  const items: DataItem[] = entries.map((entry, i) => {
    const name = nameOf(entry.path);
    const size = isMarker(entry.path) ? (entry.files ? `${filesText(Number(entry.files))} · ${sizeText(Number(entry.size))}` : "") : sizeText(Number(entry.size));
    return {
      id: `${i}-${entry.path}-${entry.version}`,
      icon: fileKindIcon[fileKindOf(entry.path)],
      title: name,
      meta: [placeOf(entry.path), `removed ${ago(entry.deletedAt)} by ${entry.deletedBy}`, size, `gone for good ${ago(entry.expiresAt, Date.now(), true)}`].filter(Boolean).join(" · "),
      searchText: entry.path,
      primaryAction: {
        label: "Restore",
        outline: true,
        disabled: restore.isPending,
        onSelect: () =>
          restore.mutate({ path: entry.path, version: entry.version }, { onSuccess: () => setRestored((r) => [entry.path, ...r.filter((p) => p !== entry.path)]) }),
      },
      ...(owner ? { removal: { label: `Delete ${name} permanently…`, consequence: "", dialog: true, run: () => setPurging(entry) } } : {}),
    };
  });

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text-body">Kept for {days} days, then gone for good. Restore puts it back where it was.</p>
      {restored.length > 0 && (
        <ul aria-label="Restored" className="flex flex-col gap-1.5">
          {restored.map((path) => (
            <li key={path} className="flex items-center gap-2 rounded-[12px] border border-accent bg-surface-2 px-3.5 py-2">
              <p role="status" className="min-w-0 flex-1 text-sm text-text">
                Restored <span className="font-medium">{nameOf(path)}</span> to {placeOf(path)}.
              </p>
              {!isMarker(path) && (
                <button type="button" onClick={() => open(path)} className={smallButton}>
                  Open
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {trash.isPending && <p className="text-sm text-muted">Loading the trash …</p>}
      {trash.isError && <FormError>{errorText(trash.error)}</FormError>}
      {restore.isError && <FormError>{errorText(restore.error)}</FormError>}
      {trash.data && (
        <ListView
          title="Trash"
          things="removed files"
          items={items}
          empty="The trash is empty."
          action={
            owner &&
            entries.length > 0 && (
              <button type="button" onClick={() => setPurging("all")} className={dangerGhost}>
                Empty trash…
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
  const passwordWindow = usePasswordWindowOpen();
  const asks = passwordWindow.known && !passwordWindow.open;
  // Read through the closure when the request is made, so the mutation cache never holds it.
  const [password, setPassword] = useState("");
  const purge = usePurgeTrash(vault, () => (asks ? password : ""));
  return (
    <ConfirmTyped
      title={entry ? `Delete ${nameOf(entry.path)} permanently?` : `Empty the trash of ${vault}?`}
      text={
        entry
          ? "It goes for good now, not when its time in the trash is up. Its history goes with it. This can't be undone."
          : count === 1
            ? "The 1 entry in the trash goes for good now, and its history goes with it. This can't be undone."
            : `All ${count} entries in the trash go for good now, and their history goes with them. This can't be undone.`
      }
      action={entry ? "Delete permanently" : "Empty trash"}
      pending={!passwordWindow.known || purge.isPending}
      error={purge.isError ? errorText(purge.error) : null}
      onConfirm={() => purge.mutate(entry ? [entry] : undefined, { onSuccess: onClose })}
      onClose={onClose}
      {...(asks ? { password, onPasswordChange: setPassword } : {})}
    />
  );
}
