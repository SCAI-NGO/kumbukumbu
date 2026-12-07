// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useRestoreNote, vaultChanged } from "../api/history";
import { fileKindOfEntry, type TreeFolder } from "../api/notes";
import { vaultOf } from "../api/paths";
import { entry } from "../commands/registry";
import { dangerButtonClass } from "../components/form";
import type { MenuItem } from "../components/Menu";
import { showToast } from "../components/Toast";
import { formatLocale, i18n } from "../i18n/i18n";
import { offlineWrites } from "../offline/writing";

/** What a folder holds, below it at any depth, markers left out: the tree's count is `notes + attachments`. */
export function contentsOf(folder: TreeFolder): { notes: number; attachments: number; folders: number } {
  return folder.folders.map(contentsOf).reduce(
    (sum, sub) => ({ notes: sum.notes + sub.notes, attachments: sum.attachments + sub.attachments, folders: sum.folders + sub.folders + 1 }),
    {
      notes: folder.notes.filter((n) => fileKindOfEntry(n) === "note").length,
      attachments: folder.notes.filter((n) => fileKindOfEntry(n) !== "note").length,
      folders: 0,
    },
  );
}

const counted = (n: number, what: "files" | "notes" | "attachments" | "subfolders") => i18n.t(`shell.folderTrash.${what}`, { count: n, n: n.toLocaleString(formatLocale()) });
export const filesText = (n: number) => counted(n, "files");

/**
 * Moves a folder to the trash with all it holds, one entry there (UX package spec §2), and says so with Undo, which
 * restores the whole folder by its marker.
 */
export function useTrashFolder() {
  const queryClient = useQueryClient();
  const restore = useRestoreNote();
  const trash = useMutation({
    mutationFn: (folder: string) => call(api.POST("/api/folders/trash", { body: { path: `${folder}/` } })),
    onSettled: (_, __, folder) => vaultChanged(queryClient, vaultOf(folder)),
  });
  return async (folder: TreeFolder) => {
    const offline = offlineWrites();
    try {
      await trash.mutateAsync(folder.path);
    } catch (err) {
      return showToast(errorText(err));
    }
    const { notes, attachments } = contentsOf(folder);
    const files = notes + attachments;
    showToast(
      files === 0 ? i18n.t("shell.moveToTrash.moved", { title: folder.name }) : i18n.t("shell.folderTrash.movedWith", { name: folder.name, files: filesText(files) }),
      offline ? [] : [{ label: i18n.t("common.undo"), run: () => restore.mutateAsync({ path: `${folder.path}/.vaultkeep` }) }],
    );
  };
}

/**
 * Move to trash in a folder's menu, with the count the tree shows. An empty folder goes at once; one with files asks
 * first, inside the menu, naming what it holds (spec §2).
 */
export function folderTrashItem(folder: TreeFolder, onTrash: (folder: TreeFolder) => void): MenuItem {
  const contents = contentsOf(folder);
  const files = contents.notes + contents.attachments;
  const count = <span className="text-[0.8125rem] text-muted">{files === 0 ? i18n.t("shell.folderTrash.empty") : filesText(files)}</span>;
  if (files === 0) return entry("folder.trash", () => onTrash(folder), { after: count, needsConnection: true });
  return entry("folder.trash", () => onTrash(folder), {
    label: i18n.t("shell.treeDrawer.trashAsks"),
    after: count,
    needsConnection: true,
    render: (close) => (
      <AskInMenu
        folder={folder}
        contents={contents}
        after={count}
        onTrash={() => {
          close();
          onTrash(folder);
        }}
      />
    ),
  });
}

function AskInMenu({ folder, contents, after, onTrash }: { folder: TreeFolder; contents: ReturnType<typeof contentsOf>; after: ReactNode; onTrash(): void }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const { icon: Icon } = entry("folder.trash", onTrash);
  const files = contents.notes + contents.attachments;
  if (!asking) {
    return (
      <button
        type="button"
        role="menuitem"
        onClick={() => setAsking(true)}
        className="-mx-2 -my-1 flex min-h-12 w-[calc(100%+1rem)] items-center gap-2.5 rounded-[8px] px-3 text-left text-[0.9375rem] text-danger hover:bg-danger/12 focus-visible:outline-2 focus-visible:outline-accent"
      >
        <Icon size={18} strokeWidth={1.8} aria-hidden className="text-danger" />
        {t("shell.treeDrawer.trashAsks")}
        <span className="ml-auto flex items-center gap-2 pl-4">{after}</span>
      </button>
    );
  }
  const parts = [
    ...(contents.notes ? [counted(contents.notes, "notes")] : []),
    ...(contents.attachments ? [counted(contents.attachments, "attachments")] : []),
    ...(contents.folders ? [counted(contents.folders, "subfolders")] : []),
  ];
  return (
    <div role="group" aria-label={t("shell.folderTrash.ask", { name: folder.name })} className="flex flex-col gap-2 px-1 py-1">
      <p className="text-[0.9375rem] font-medium text-text">{t("shell.folderTrash.ask", { name: folder.name })}</p>
      <p className="text-[0.8125rem] text-muted">{parts.join(", ")}</p>
      <div className="flex justify-end gap-2">
        {/* The focus stays in the menu: on the entry it came from. */}
        <button type="button" autoFocus onClick={() => setAsking(false)} className="min-h-11 rounded-[8px] px-3 text-[0.9375rem] text-text hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent">
          {t("common.cancel")}
        </button>
        <button type="button" onClick={onTrash} className={dangerButtonClass}>
          {t("shell.folderTrash.confirm", { files: filesText(files) })}
        </button>
      </div>
    </div>
  );
}
