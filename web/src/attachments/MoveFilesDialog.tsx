// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { errorText } from "../api/error-text";
import { findFolder, useMove, useTree, type TreeFolder } from "../api/notes";
import { folderOf, titleOf, vaultOf } from "../api/paths";
import { withoutSourceFolders } from "../vaults/sourceFolders";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";

const allFolders = (f: TreeFolder): TreeFolder[] => [f, ...f.folders.flatMap(allFolders)];

/** `/Work/projects/deep` → `Work / projects / deep`, the vault's root as `Work (top level)`, as the move dialog says it. */
const folderLabel = (t: TFunction, path: string) => (path.split("/").length === 2 ? t("attachments.moveFiles.topLevel", { vault: path.slice(1) }) : path.slice(1).split("/").join(" / "));

/**
 * Moves several images and PDFs of one vault into a folder of it (`POST /api/move`, one after the other), each
 * keeping its name; the server rewrites the links to each, as for one. A name the folder has already stops it before
 * anything moves; a refusal on the way stops it there, naming the file and saying how many moved, and a second try
 * moves only those left. `onMoved` hears the paths that moved (their old ones).
 */
export default function MoveFilesDialog({ paths, onClose, onMoved }: { paths: string[]; onClose(): void; onMoved(moved: string[]): void }) {
  const { t } = useTranslation();
  const id = useId();
  const tree = useTree(vaultOf(paths[0]));
  const move = useMove();
  const [parent, setParent] = useState(() => folderOf(paths[0]));
  // What is still to move: after a refusal, the files that didn't go yet.
  const [remaining, setRemaining] = useState(paths);
  const [movedSoFar, setMovedSoFar] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Not closed while files are moving: what moved and what didn't would be lost.
  const dialog = useDialog<HTMLFormElement>(() => !pending && onClose());
  const [done, setDone] = useState<string | null>(null);
  const folders = tree.data ? allFolders(withoutSourceFolders(tree.data.root)).map((f) => f.path) : [parent];
  const moving = remaining.filter((p) => folderOf(p) !== parent);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setProblem(null);
    const there = tree.data && findFolder(tree.data.root, parent);
    const taken = new Set([...(there?.notes ?? []), ...(there?.folders ?? [])].map((n) => n.name.toLowerCase()));
    const clash = moving.map(titleOf).filter((name) => taken.has(name.toLowerCase()));
    const twice = moving.map(titleOf).filter((name, i, all) => all.findIndex((n) => n.toLowerCase() === name.toLowerCase()) !== i);
    if (clash.length + twice.length > 0) return setProblem(t("attachments.moveFiles.clash", { names: [...new Set([...clash, ...twice])].map((name) => t("attachments.moveFiles.quoted", { name })).join(", ") }));

    setPending(true);
    const moved: string[] = [];
    try {
      for (const from of moving) {
        await move.mutateAsync({ from, to: `${parent}/${titleOf(from)}` });
        moved.push(from);
      }
      const all = movedSoFar + moved.length;
      setDone(t("attachments.moveFiles.moved", { count: all, n: all.toLocaleString(formatLocale()) }));
    } catch (error) {
      const failed = moving[moved.length];
      setProblem(
        moved.length > 0
          ? t("attachments.moveFiles.failedAfter", { moved: moved.length, total: moving.length, name: titleOf(failed), error: errorText(error) })
          : t("attachments.moveFiles.failed", { name: titleOf(failed), error: errorText(error) }),
      );
    } finally {
      setPending(false);
      setMovedSoFar((n) => n + moved.length);
      setRemaining((r) => r.filter((p) => !moved.includes(p)));
      if (moved.length > 0) onMoved(moved);
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 p-3 sm:items-center">
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={(e) => void submit(e)}
        className="k-sheet flex w-full max-w-md flex-col gap-4 rounded-[16px] border border-line bg-surface p-[1.125rem] pb-[max(18px,env(safe-area-inset-bottom))]"
      >
        <h2 id={`${id}-title`} className="text-[1.25rem] font-bold break-words text-text">
          {done ? t("attachments.moveFiles.done") : t("attachments.moveFiles.title", { count: remaining.length, n: remaining.length.toLocaleString(formatLocale()) })}
        </h2>
        {done ? (
          <>
            <p role="status" className="text-text-body">
              {done}
            </p>
            <button type="button" data-autofocus onClick={onClose} className={primaryButtonClass}>
              {t("common.done")}
            </button>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-folder`} className={labelClass}>
                {t("attachments.folder")}
              </label>
              <select id={`${id}-folder`} data-autofocus value={parent} onChange={(e) => setParent(e.target.value)} className={inputClass}>
                {folders.map((p) => (
                  <option key={p} value={p}>
                    {folderLabel(t, p)}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-sm text-muted">{t("attachments.moveFiles.keepNames")}</p>
            {problem && <FormError>{problem}</FormError>}
            <div className="flex gap-2.5">
              <button type="button" disabled={pending} onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
                {t("common.cancel")}
              </button>
              <button type="submit" disabled={pending || moving.length === 0} className={`${primaryButtonClass} flex-1`}>
                {t("attachments.move")}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
