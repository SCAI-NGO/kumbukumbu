// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { errorText } from "../api/error-text";
import { findFolder, useIsArticle, useMove, useTree, useVaults, type TreeFolder } from "../api/notes";
import { fileKindOf, folderOf, titleOf, vaultOf } from "../api/paths";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { i18n } from "../i18n/i18n";
import { useEditor } from "../state/editor";
import { movedPanesUrl, panesNow } from "./openInPane";

/** What is being moved: a note (`/Work/plan.md`), an image or PDF (`/Work/shot.png`) or a folder (`/Work/projects`). */
export type MoveSubject = { kind: "note" | "attachment" | "folder"; path: string };

const allFolders = (f: TreeFolder): TreeFolder[] => [f, ...f.folders.flatMap(allFolders)];

const holdsArticle = (f: TreeFolder | undefined): boolean => !!f && (f.notes.some((n) => n.source) || f.folders.some(holdsArticle));

/** `/Work/projects/deep` → `Work / projects / deep`, the vault's root as `Work (top level)`. */
const folderLabel = (path: string) => (path.split("/").length === 2 ? i18n.t("shell.move.topLevel", { vault: path.slice(1) }) : path.slice(1).split("/").join(" / "));

/** The server's sentence after its first `; `: what happened to the links (`rewrote 2 links in …`). */
function linksSentence(message: string) {
  const rest = message.slice(message.indexOf("; ") + 2);
  return message.includes("; ") ? rest[0].toUpperCase() + rest.slice(1) + "." : null;
}

/**
 * Renames a note, attachment or folder, or moves it to another folder of its vault (`POST /api/move`). The server
 * rewrites every link the move would break, in the same batch, so links keep leading to it; the dialog says so
 * before, and names the notes it changed after. An attachment keeps its extension, which says what it holds: the
 * name is edited without it. `onMoved` hears the new path.
 *
 * The vault, its own by default, can be another the user may write (ADR 0103): links can't follow it there, its
 * embedded files come along as copies, and the original goes to its vault's trash with its history. The dialog says so
 * before, in place of the sentence about links.
 */
export default function MoveDialog({ subject, onClose, onMoved }: { subject: MoveSubject; onClose(): void; onMoved?(path: string): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const from = vaultOf(subject.path);
  const [vault, setVault] = useState(from);
  const all = useVaults().data ?? [];
  // An article never leaves her Kumbu² (mount vaults design §3.2), and a copy elsewhere would stand on its own: an
  // article, or a folder holding one, stays in its vault; her own notes beside them go where she likes. A note is
  // known for one by its read as well as by the tree, which may still be coming in.
  const fromTree = useTree(from).data;
  const article = useIsArticle(subject.kind === "note" ? subject.path : null);
  const pinned = subject.kind === "note" ? article : subject.kind === "folder" && !!fromTree && holdsArticle(findFolder(fromTree.root, subject.path));
  const vaults = all.filter((v) => v.name === from || (!pinned && v.canWrite && !v.pending));
  const across = vault !== from;
  const tree = useTree(vault);
  const move = useMove();
  const navigate = useNavigate();
  const isNote = subject.kind === "note";
  const isFile = subject.kind !== "folder";
  const baseName = subject.path.slice(subject.path.lastIndexOf("/") + 1);
  const extension = subject.kind === "attachment" ? baseName.slice(baseName.lastIndexOf(".")) : "";
  const [name, setName] = useState(isNote ? titleOf(subject.path) : baseName.slice(0, baseName.length - extension.length));
  const [parent, setParent] = useState(folderOf(subject.path));
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // A folder can't go into itself or below itself. The tree of a vault just chosen may still be the last one's.
  const folders = tree.data && vaultOf(tree.data.root.path) === vault ? allFolders(tree.data.root).filter((f) => isFile || (f.path !== subject.path && !f.path.startsWith(`${subject.path}/`))) : [];
  // An attachment's extension typed in as well is taken as the one it keeps, not doubled.
  const stem = extension && name.trim().toLowerCase().endsWith(extension.toLowerCase()) ? name.trim().slice(0, -extension.length) : name.trim();
  const fileName = isNote && !/\.md$/i.test(name.trim()) ? `${name.trim()}.md` : stem + extension;
  const target = `${parent}/${fileName}`;
  const unchanged = target === subject.path;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setProblem(null);
    if (!name.trim() || name.includes("/")) return setProblem(t("shell.move.badName"));
    const there = tree.data && findFolder(tree.data.root, parent);
    // Moving onto a folder would put it inside that folder: the server's `mv`, not what this dialog says. The folder
    // itself is no such folder (a rename that changes only case).
    if (there?.folders.some((f) => f.path.toLowerCase() === target.toLowerCase() && f.path !== subject.path)) return setProblem(t("shell.move.folderExists", { name: fileName }));
    if (there?.notes.some((n) => n.path.toLowerCase() === target.toLowerCase() && n.path !== subject.path)) {
      return setProblem(t(isNote ? "shell.move.noteExists" : "shell.move.fileExists", { name: fileName }));
    }

    // The open note's pending text is saved first: once moved, a save to the old path would make a new note there.
    const save = useEditor.getState().beforeRead;
    if (save && !(await save())) return setProblem(t("shell.renameVault.unsaved"));

    const source = isFile ? subject.path : `${subject.path}/`;
    move.mutate(
      // Into another vault the path is the one chosen, never a folder found there by the time it arrives.
      { from: source, to: target, exact: across },
      {
        onSuccess: (result) => {
          // Either pane's note may have moved; the URL follows both.
          const url = movedPanesUrl(panesNow(useEditor.getState()), source, target);
          useEditor.getState().moved(source, target);
          if (url) navigate(url, { replace: true });
          onMoved?.(target);
          // The server's sentence about links is about the vault it stayed in.
          setDone((!across && linksSentence(result.message)) || t("shell.move.moved"));
        },
      },
    );
  };

  const what = isNote ? "note" : !isFile ? "folder" : (({ pdf: "pdf", text: "file", file: "file" } as const)[fileKindOf(subject.path) as string] ?? "image");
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
          {done ? t(`shell.move.done.${what}`) : t("shell.move.title", { name: isFile ? titleOf(subject.path) : name })}
        </h2>
        {done ? (
          <>
            <p role="status" className="text-text-body">{done}</p>
            <button type="button" data-autofocus onClick={onClose} className={primaryButtonClass}>
              {t("common.done")}
            </button>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-name`} className={labelClass}>
                {t("shell.newFolder.name")}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id={`${id}-name`}
                  data-autofocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={`${inputClass} min-w-0 flex-1`}
                />
                {extension && <span className="flex-none font-mono text-text-body">{extension}</span>}
              </div>
            </div>
            {vaults.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-vault`} className={labelClass}>
                  {t("shell.move.vault")}
                </label>
                <select
                  id={`${id}-vault`}
                  value={vault}
                  onChange={(e) => {
                    setVault(e.target.value);
                    setParent(e.target.value === from ? folderOf(subject.path) : `/${e.target.value}`);
                  }}
                  className={inputClass}
                >
                  {vaults.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-folder`} className={labelClass}>
                {t("shell.move.folder")}
              </label>
              <select id={`${id}-folder`} value={parent} onChange={(e) => setParent(e.target.value)} className={inputClass}>
                {(folders.length ? folders.map((f) => f.path) : [parent]).map((p) => (
                  <option key={p} value={p}>
                    {folderLabel(p)}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-sm text-muted">
              {across ? t("shell.move.across", { vault: from }) : t(`shell.move.links.${what}`)}
            </p>
            {problem && <FormError>{problem}</FormError>}
            {move.isError && <FormError>{errorText(move.error)}</FormError>}
            <div className="flex gap-2.5">
              <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
                {t("common.cancel")}
              </button>
              <button type="submit" disabled={move.isPending || unchanged || !name.trim()} className={`${primaryButtonClass} flex-1`}>
                {t("shell.move.submit")}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
