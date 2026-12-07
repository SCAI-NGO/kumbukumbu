// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { components } from "../api/schema";
import { errorText } from "../api/error-text";
import { useRestoreNote } from "../api/history";
import { useDeleteFile } from "../api/notes";
import { titleOf, vaultOf } from "../api/paths";
import { showToast } from "../components/Toast";
import { useTrashNote } from "../note/NoteView";
import { offlineWrites } from "../offline/writing";
import { useOpenNote } from "./openInPane";
import type { DeleteSubject } from "./TreeDrawer";

type Publications = components["schemas"]["VaultPublicationsView"];
type Vault = components["schemas"]["VaultView"];

/** Whether the vault's list, as the owner's menus have read it, holds `path` published. */
export const isPublished = (list: Publications | undefined, path: string) => !!list?.publications.some((p) => p.path === path);

/**
 * Move to trash (UX package spec §1, §0.5): without asking, then "“plan” moved to trash · Undo"; Undo puts it back
 * where it was, and opens a note that was open again. A published note is the exception, as the trash can't give its
 * link back: `ask` opens the question. Offline, the copy trashes the note and there is no Undo, as the trash is the
 * server's. `shown` tells whether a note is open in a pane.
 */
export function useMoveToTrash(ask: (subject: DeleteSubject) => void, shown: (path: string) => boolean) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { trash } = useTrashNote();
  const removeFile = useDeleteFile();
  const restore = useRestoreNote();
  const openNote = useOpenNote();

  return async (subject: DeleteSubject) => {
    const { path } = subject;
    // Only the owner is asked: what she publishes is hers, and a member's question would only tell her it is published.
    const own = !!queryClient.getQueryData<Vault[]>(["vaults"])?.some((v) => v.name === vaultOf(path) && v.owner == null);
    if (subject.kind === "note" && own && isPublished(queryClient.getQueryData<Publications>(["publications", vaultOf(path)]), path)) return ask(subject);
    const open = subject.kind === "note" && shown(path);
    const offline = offlineWrites();
    try {
      if (subject.kind === "note") {
        if ((await trash(path, open)) === "unsaved") return showToast(t("shell.moveToTrash.unsaved", { title: titleOf(path) }));
      } else {
        await removeFile.mutateAsync({ path, version: subject.version });
      }
    } catch (err) {
      return showToast(errorText(err));
    }
    const undo = async () => {
      await restore.mutateAsync({ path });
      if (open) openNote(path);
    };
    showToast(t("shell.moveToTrash.moved", { title: titleOf(path) }), offline ? [] : [{ label: t("common.undo"), run: undo }]);
  };
}
