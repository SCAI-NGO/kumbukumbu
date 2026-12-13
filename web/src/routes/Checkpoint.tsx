// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronRight, Folder, SquareKanban } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { errorText } from "../api/error-text";
import { findFolder, type TreeFolder } from "../api/notes";
import { useCheckpointTree } from "../api/history";
import { boardUrl, checkpointUrl, crumbOf, fileKindOf, folderOf, isAttachment, pathFromRoute, titleOf, viewUrl, type LightboxState } from "../api/paths";
import { fileIcon } from "../components/fileKindIcon";
import { timeText } from "../components/Sheet";
import CheckpointNote from "../note/CheckpointNote";
import { rows } from "../shell/TreeDrawer";
import { withoutSourceFolders } from "../vaults/sourceFolders";

const linkClass =
  "flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[8px] pr-2.5 text-[0.9375rem] text-text-body focus-visible:outline-2 focus-visible:outline-accent";

/**
 * A vault as a checkpoint held it, read-only by construction: this page mounts neither the shell, the editor nor
 * the autosave, and asks only for the checkpoint's own tree and notes. Its images and PDFs open in the lightbox as
 * the checkpoint held them, paging through their folder's.
 */
export default function Checkpoint() {
  const { t } = useTranslation();
  const { vault = "", name = "", "*": rest } = useParams();
  const navigate = useNavigate();
  const tree = useCheckpointTree(vault, name);
  const path = rest ? pathFromRoute(vault, rest) : null;
  // An article's pictures lie in its source's folder: shown in the article, not listed.
  const listed = useMemo(() => tree.data && withoutSourceFolders(tree.data.root), [tree.data]);
  // Every folder open at first: a checkpoint is browsed to find a note, not tidied.
  const [closed, setClosed] = useState<Record<string, boolean>>({});

  const back = (
    <button
      type="button"
      onClick={() => navigate("/")}
      className="min-h-11 flex-none rounded-[8px] border border-on-accent/40 px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-accent"
    >
      {t("routes.checkpoint.back")}
    </button>
  );

  return (
    <div className="flex h-dvh flex-col bg-bg">
      <section aria-label={t("routes.checkpoint.label")} className="flex items-center gap-3 bg-accent px-4 py-2 text-on-accent">
        <p className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">
          {tree.data ? t("routes.checkpoint.titleAt", { name, time: timeText(tree.data.checkpoint.createdAt) }) : t("routes.checkpoint.title", { name })}
        </p>
        {back}
      </section>

      {tree.isError && <p className="p-4 text-text">{errorText(tree.error)}</p>}
      {tree.isPending && <p className="p-4 text-sm text-muted">{t("routes.checkpoint.loading")}</p>}
      {tree.data && !tree.isError && path === null && !holdsNotes(listed!) && (
        <p className="p-4 text-text">{t("routes.checkpoint.empty")}</p>
      )}
      {tree.data && !tree.isError && path === null && holdsBoard(tree.data.root, vault) && (
        <Link to={boardUrl(vault, name)} className={`${linkClass} mx-2 mt-2 flex-none border border-line bg-surface-2 px-3`}>
          <SquareKanban size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
          {t("routes.checkpoint.board")}
        </Link>
      )}
      {tree.data && !tree.isError && path === null && holdsNotes(listed!) && (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {rows(listed!, Object.fromEntries(allFolders(listed!).map((p) => [p, !closed[p]]))).map((row) => (
            <li key={row.kind === "folder" ? row.folder.path : row.path} className="flex items-center" style={{ paddingLeft: row.depth * 18 }}>
              {row.kind === "folder" ? (
                <button
                  type="button"
                  aria-expanded={row.open}
                  onClick={() => setClosed((c) => ({ ...c, [row.folder.path]: row.open }))}
                  className={`${linkClass} pl-1.5 text-left font-medium`}
                >
                  <ChevronRight size={14} aria-hidden className={`flex-none text-dim transition-transform ${row.open ? "rotate-90" : ""}`} />
                  <Folder size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
                  <span className="min-w-0 flex-1 truncate">{row.folder.name}</span>
                </button>
              ) : (
                <FileLink root={tree.data.root} vault={vault} name={name} path={row.path} />
              )}
            </li>
          ))}
        </ul>
      )}
      {tree.data && !tree.isError && path !== null && (
        <>
          <div className="flex min-h-11 items-center gap-2 border-b border-line px-4 text-sm">
            <Link to={checkpointUrl(vault, name)} className="flex-none text-accent-text underline underline-offset-[3px]">
              {t("routes.checkpoint.all")}
            </Link>
            <span className="min-w-0 truncate font-mono text-[0.75rem] text-muted">{crumbOf(path)}</span>
          </div>
          <CheckpointNote key={`${name}/${path}`} vault={vault} name={name} createdAt={tree.data.checkpoint.createdAt} path={path} />
        </>
      )}
    </div>
  );
}

function FileLink({ root, vault, name, path }: { root: TreeFolder; vault: string; name: string; path: string }) {
  const kind = fileKindOf(path);
  const Icon = fileIcon(path, kind);
  const attachments = kind === "note" ? [] : (findFolder(root, folderOf(path))?.notes.filter((n) => isAttachment(n.path)).map((n) => n.path) ?? [path]);
  return (
    <Link
      to={kind === "note" ? checkpointUrl(vault, name, path) : viewUrl(path, { checkpoint: name })}
      state={kind === "note" ? undefined : ({ paths: attachments } satisfies LightboxState)}
      data-file-kind={kind}
      className={`${linkClass} pl-[1.375rem]`}
    >
      <Icon size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
      <span className="min-w-0 flex-1 truncate">{titleOf(path)}</span>
    </Link>
  );
}

/** Whether the checkpoint holds the vault's board definition, `/<Vault>/Board/Board.md`. */
const holdsBoard = (root: TreeFolder, vault: string) => !!findFolder(root, `/${vault}/Board`)?.notes.some((n) => n.name === "Board.md");

const holdsNotes = (f: TreeFolder): boolean => f.notes.length > 0 || f.folders.some(holdsNotes);

const allFolders = (f: TreeFolder): string[] => f.folders.flatMap((sub) => [sub.path, ...allFolders(sub)]);
