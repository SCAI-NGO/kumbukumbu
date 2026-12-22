// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { Archive, BotOff, CalendarClock, CalendarDays, ChevronRight, CircleHelp, Clock, CircleUserRound, Ellipsis, EyeOff, Folder, FolderCog, Lock, LogOut, Plus, Scale, Settings, SquareKanban, SquareTerminal, SquareCheck, Table2 } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { Link, useMatch, useNavigate } from "react-router-dom";
import { openInNewTab } from "../tabs/useTabs";
import { useShallow } from "zustand/react/shallow";
import { useBoardAction } from "../api/board";
import { api } from "../api/client";
import { errorText } from "../api/error-text";
import { atLeast, fileKindOfEntry, findFolder, hasArticle, isDrive, isMarked, markSentence, marksOf, mayChange, notForAiOf, notForAiSentence, ownerLabel, roleOf, useLevel, usePaste, useSetNotForAi, useSetReadOnly, useTree, useVaults, type Level, type TreeFolder, type VaultView } from "../api/notes";
import { boardUrl, calendarUrl, folderOf, historyUrl, inSkills, inVault, manuscriptUrl, publishableAsNote, titleOf, vaultOf, viewUrl, type FileKind, type LightboxState } from "../api/paths";
import { usePublications, usePublishEnabled } from "../api/publications";
import { storageText } from "../api/storage";
import { entry, type Place } from "../commands/registry";
import { JobsDot, JobsLine } from "../jobs/JobsLine";
import { driveItems, showDriveDialog, useDriveFolders, useDriveWrites } from "../drives/files";
import { LoadBoundary, LoadFailedSheet } from "../components/AppError";
import { formatLocale, i18n } from "../i18n/i18n";
import { useLegal } from "../legal/legal";
import { isBaseFile, useQueryList } from "../queries/queryList";
import { fileIcon } from "../components/fileKindIcon";
import { FormError } from "../components/form";
import { Menu, type MenuItem } from "../components/Menu";
import { LeaveDialog } from "../components/shownOnce";
import { useOfflineCopy } from "../offline/copy";
import { lockEverywhere, NEEDS_CONNECTION, uploaded, useOffline, useOfflineMode } from "../offline/mode";
import SignOutDialog from "../offline/SignOutDialog";
import { PENDING_NOTICE, signOutOffline } from "../offline/unlock";
import { topDialog, useDialog } from "../hooks/useDialog";
import { sidebarPane, usePaneWidth } from "../hooks/usePaneWidth";
import { useTruncated } from "../hooks/useTruncated";
import DiscreetPill, { DiscreetFrame, useRevealed } from "../discreet/DiscreetPill";
import PinDialog from "../discreet/PinDialog";
import { goneVault, useDiscreet } from "../discreet/state";
import { useEditor } from "../state/editor";
import SourceMark from "../external/SourceMark";
import { useOfferedSources } from "../external/sources";
import { useWikipediaAccount } from "../wikipedia/api";
import UpdateAll from "../wikipedia/UpdateAll";
import { useWide } from "../hooks/useWide";
import { useOpenNote } from "./openInPane";
import { labelOf } from "../shortcuts/registry";
import { isPhone } from "../update/InstallHint";
import { extOf, photoName } from "../upload/photoName";
import { useSession } from "../state/session";
import { useMarking } from "./ConfirmMark";
import { copyItems, filePathText, noteNames, type NoteNames } from "./copyItems";
import { folderTrashItem, useTrashFolder } from "./FolderTrash";
import type { MoveSubject } from "./MoveDialog";
import { publishingItems } from "./publishingItems";
import { withoutSourceFolders } from "../vaults/sourceFolders";
import { filterTree, usedFlags } from "./treeFilter";
import { orderTree, useTreeOrder } from "./treeOrder";
import TreeTools, { type TreeSearch } from "./TreeTools";
import { useFileClipboard, type CopiedItem } from "../state/fileClipboard";
import { useCopied } from "./useCopied";
import { useNoteEntry } from "../calendar/api";
import { calendarItems, useRemoveFromCalendar, useTaskSwitch } from "../calendar/DateDialog";
import { handoffable, openHandoff } from "../handoff/store";
import Badge from "../calendar/Badge";
import { useBadge } from "../calendar/useBadge";
import { useAccessRequests } from "../api/accessRequests";
import { useIsAdmin } from "../routes/admin/AdminOnly";
import type { FlagName } from "../flags/api";
import { flagItem } from "../flags/flagItem";
import { flaggable } from "../flags/FlagMenu";
import FlagIcon from "../flags/FlagIcon";
import VaultSwitcher from "./VaultSwitcher";
import DriveStatus from "./DriveStatus";
import { forgetLastNote } from "./lastNote";
import { useKeepOffline } from "../offline/keepOffline";
import { useWatchItem } from "../watch/WatchItem";
import ResizeHandle from "./ResizeHandle";
import { useVaultMenu, type VaultSheet } from "./vaultMenu";
import { templatesFolder } from "../note/templates";
import { useDeviceState } from "../queries/deviceState";

const PublishDialog = lazy(() => import("./PublishDialog"));

/** The docked sidebar's id: the top bar's button controls it. */
export const sidebarId = "file-tree";

export type Row =
  | { kind: "folder"; folder: TreeFolder; depth: number; count: number; open: boolean }
  | {
      kind: "note";
      path: string;
      depth: number;
      fileKind: FileKind;
      version?: string | null;
      flag?: string | null;
      readOnlyMine?: boolean | null;
      readOnlyOwner?: boolean | null;
      notForAiMine?: boolean | null;
      notForAiOwner?: boolean | null;
      source?: boolean | null;
      external?: string | null;
      /** A Zotero item's note: its PDF, shown beneath it while `pdfOpen`. */
      pdf?: string;
      pdfOpen?: boolean;
      /** A Zotero item's PDF, beneath its note: it goes where the note goes, so it has nothing of its own to move it by. */
      of?: string;
    };

/** What a tree entry holds, as the server says (`kind`); an entry without one is a note. */

const count = (f: TreeFolder): number => f.notes.length + f.folders.reduce((n, sub) => n + count(sub), 0);

/**
 * The visible rows in the order of `folder` (the server's, or `orderTree`'s): as `ls`, a level's folders first, then its
 * notes and attachments. A Zotero item's PDF one step in beneath its note (Zotero items design §3.3), unless `foldedPdfs`
 * names the note.
 */
export function rows(folder: TreeFolder, expanded: Record<string, boolean>, depth = 0, foldedPdfs: Record<string, boolean> = {}): Row[] {
  return [
    ...folder.folders.flatMap((f): Row[] => {
      const open = !!expanded[f.path];
      return [{ kind: "folder", folder: f, depth, count: count(f), open }, ...(open ? rows(f, expanded, depth + 1, foldedPdfs) : [])];
    }),
    ...folder.notes.flatMap((n): Row[] => {
      const pdfOpen = !foldedPdfs[n.path];
      const note: Row = { kind: "note", path: n.path, depth, fileKind: fileKindOfEntry(n), version: n.version, flag: n.flag, readOnlyMine: n.readOnlyMine, readOnlyOwner: n.readOnlyOwner, notForAiMine: n.notForAiMine, notForAiOwner: n.notForAiOwner, source: n.source, external: n.external, ...(n.pdf ? { pdf: n.pdf.path, pdfOpen } : {}) };
      return n.pdf && pdfOpen ? [note, { kind: "note", path: n.pdf.path, depth: depth + 1, fileKind: fileKindOfEntry(n.pdf), version: n.pdf.version, of: n.path }] : [note];
    }),
  ];
}

const rowParts = "flex min-w-0 flex-1 items-center gap-2 rounded-[8px] pr-2.5 text-left text-[0.9375rem] focus-visible:outline-2 focus-visible:outline-accent";
const rowClass = `${rowParts} min-h-11`;
const menuButtonClass = "flex size-11 items-center justify-center rounded-[8px] text-muted focus-visible:outline-2 focus-visible:outline-accent";

/**
 * The owner's publishing in her own vault's tree; none for a member (publish spec §3.10). `marks` and `published` are
 * undefined until the vault's publications are in.
 */
type Publishing = {
  marks: readonly string[] | undefined;
  published: readonly string[] | undefined;
  enabled: boolean;
  vault: VaultView | undefined;
  onPublish(note: string): void;
  onMark(path: string, marked: boolean): void;
};

const entriesOf = (publishing: Publishing | null, path: string, note: boolean): MenuItem[] =>
  publishing
    ? publishingItems({
        path,
        note,
        marks: publishing.marks,
        mayPublish: publishing.enabled && !!publishing.published && !publishing.published.includes(path) && publishableAsNote(publishing.vault, path),
        onPublish: () => publishing.onPublish(path),
        onMark: (marked) => publishing.onMark(path, marked),
      })
    : [];

/** The row's mark of a note, file or folder marked unpublishable itself. */
const UnpublishableMark = () => <EyeOff size={14} role="img" aria-label={i18n.t("shell.publishing.unpublishable")} className="flex-none text-dim" />;

type FolderActions = {
  onNewNote(folder: string): void;
  /** New note from template… (ADR 0122): the vault's templates to choose from, the note in `folder`. */
  onNewFromTemplate(folder: string): void;
  onNewFolder(parent: string): void;
  onMove(subject: MoveSubject): void;
  onTrash(folder: TreeFolder): void;
  /** Take photo: the camera, its photo into `folder`. */
  onPhoto(folder: string): void;
  /** Compile as manuscript…: the folder's notes as one document (ADR 0131). */
  onManuscript(folder: string): void;
  copy(text: string): void;
  /** The caller's level in the vault: below `write` a folder has no actions, and the board's folder wants `maintain`. */
  level: Level;
  publishing: Publishing | null;
  /** Keep offline for a folder (its path in the vault, "" the vault): only with a copy on this device. */
  keepOffline(folder: string): MenuItem[];
  /** "Watch for changes" for the folder at this path (ADR 0139). */
  watch(path: string, kind: "folder"): MenuItem[];
  /** Copy: the folder into the tree's clipboard (ADR 0103). */
  onCopyItem(item: CopiedItem): void;
  /** Paste: what the tree's clipboard holds, copied into `folder`; null while it holds nothing. */
  paste: { name: string; into(folder: string): void } | null;
  /**
   * Whether she may add external notes into the folder: the server offers a source (external notes design §5.1), and
   * the folder is no skills location, where the server takes no article.
   */
  addFrom(folder: string): boolean;
  /** Whether a drive's folder takes an upload, though the drive is no vault to write in (writing to drives design §9). */
  uploads(folder: string): boolean;
  /** Update articles in this folder…, where the server offers Wikipedia to update them from; null where it doesn't. */
  onUpdateArticles: ((folder: string) => void) | null;
};

/** The board's folder: `Board` at the vault's top, holding the board. */
const isBoardFolder = (folder: TreeFolder) => folder.path.split("/").length === 3 && folder.name === "Board" && folder.notes.some((n) => n.name === "Board.md");

/**
 * The items of a folder's menu (the vault's root too, which can't be moved nor trashed; the toolbar's menu adds the
 * vault's own entries to them), in the blocks of UX package spec §2: create, copy, organise, publish, Move to trash.
 */
/** The folder of the AI actions' prompts (1.1.0), reserved in 1.0.0 as one of the app's own: `/Work/Prompts`. */
export const promptsFolder = (vault: string) => `/${vault}/Prompts`;

/** A folder the tree shows before it is there, Prompts: something to put notes into, not yet to move, copy or trash. */
type Reserved = TreeFolder & { reserved?: true };

/** The vault's tree with Prompts at its top level, empty and reserved, where nobody made it yet. */
const withPrompts = (root: TreeFolder, vault: string): TreeFolder =>
  root.folders.some((f) => f.path === promptsFolder(vault))
    ? root
    : { ...root, folders: [...root.folders, { name: "Prompts", path: promptsFolder(vault), folders: [], notes: [], reserved: true } as Reserved] };

function folderItems(folder: TreeFolder, { onNewNote, onNewFromTemplate, onNewFolder, onMove, onTrash, onPhoto, onManuscript, copy, level, publishing, keepOffline, onCopyItem, paste, watch, addFrom, uploads, onUpdateArticles }: FolderActions): MenuItem[] {
  const reserved = (folder as Reserved).reserved === true;
  const inner = !reserved && folder.path.split("/").length > 2;
  const writes = atLeast(level, "write");
  const moves = inner && mayChange(level, folder.path);
  // Offline, the copy makes notes only (offline mode design §3): folders, files and moves need a connection.
  return [
    ...(writes
      ? [
          entry("folder.new-note", () => onNewNote(folder.path)),
          // Not in the board's folder, where a new note is a card. A note made offline starts as a heading alone (api/notes.ts).
          ...(isBoardFolder(folder) ? [] : [entry("folder.new-from-template", () => onNewFromTemplate(folder.path), { needsConnection: true })]),
          entry("folder.new-folder", () => onNewFolder(folder.path), { needsConnection: true }),
          entry("folder.upload", () => useEditor.getState().openUpload(folder.path), { needsConnection: true }),
          // Only where the browser opens a camera: on a desktop it would open the file chooser, as Upload here… does.
          ...(isPhone() ? [entry("folder.photo", () => onPhoto(folder.path), { needsConnection: true })] : []),
          // The vault's top has it in the vault's menu.
          ...(inner && addFrom(folder.path) ? [entry("folder.add-from", () => useEditor.getState().setAddFrom(folder.path), { needsConnection: true })] : []),
          // Its articles, below it too, asked for what changed (mount vaults design §6); the vault's menu has it for the vault.
          ...(inner && onUpdateArticles && hasArticle(folder) ? [entry("folder.update-articles", () => onUpdateArticles(folder.path), { needsConnection: true })] : []),
          ...(paste && !reserved ? [pasteItem(paste, folder.path)] : []),
        ]
      : uploads(folder.path)
        ? [
            entry("folder.upload", () => useEditor.getState().openUpload(folder.path), { needsConnection: true }),
            ...(isPhone() ? [entry("folder.photo", () => onPhoto(folder.path), { needsConnection: true })] : []),
          ]
        : []),
    // Reading only: every member may compile what they can read.
    ...(inner ? [entry("folder.manuscript", () => onManuscript(folder.path))] : []),
    ...(inner ? [entry("file.copy", () => onCopyItem({ kind: "folder", path: folder.path }))] : []),
    // The vault's own path is its name: the vault menu has it otherwise.
    ...(inner ? [entry("file.copy-path", () => copy(filePathText(folder.path)))] : []),
    ...(inner ? watch(folder.path, "folder") : []),
    ...(moves ? [entry("file.rename", () => onMove({ kind: "folder", path: folder.path }), { needsConnection: true })] : []),
    // The vault itself is no folder to mark.
    ...(inner ? entriesOf(publishing, folder.path, false) : []),
    ...(reserved ? [] : keepOffline(inVault(folder.path))),
    ...(moves ? [folderTrashItem(folder, onTrash)] : []),
  ];
}

/** How the clipboard names an item: a note by its title, a file or folder by its name. */
const shownName = (path: string) => (path.toLowerCase().endsWith(".md") ? titleOf(path) : path.slice(path.lastIndexOf("/") + 1));

/** Paste “plan” here: the tree's clipboard into `folder`, of this vault or another (ADR 0103). */
const pasteItem = (paste: NonNullable<FolderActions["paste"]>, folder: string): MenuItem =>
  entry("folder.paste", () => paste.into(folder), { label: i18n.t("shell.paste.here", { name: paste.name }), needsConnection: true });

function FolderMenu({ folder, ...actions }: FolderActions & { folder: TreeFolder }) {
  const { t } = useTranslation();
  const items = folderItems(folder, actions);
  if (items.length === 0) return null;
  return (
    <Menu label={t("shell.treeTools.actionsFor", { vault: folder.name })} items={items} placement="below" className={menuButtonClass}>
      <Ellipsis size={18} aria-hidden />
    </Menu>
  );
}

/**
 * A folder's entry; the selected one (just made, or found by its name) is marked, and the first time it is shown
 * after that, scrolled to and focused: once only, not again each time it is shown anew (its parent opened again).
 * A `special` one (a folder the app itself uses: the vault's Calendar, Board, Templates, Prompts) has its icon and name in the
 * accent's text colour, without the background that marks the selected one.
 */
function FolderButton({
  folder,
  count,
  open,
  selected,
  unpublishable,
  special = false,
  onToggle,
}: {
  folder: TreeFolder;
  count: number;
  open: boolean;
  selected: boolean;
  unpublishable: boolean;
  special?: boolean;
  onToggle(): void;
}) {
  const { t } = useTranslation();
  const { ref, ...truncated } = useTruncated<HTMLSpanElement>(folder.name);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!selected || !useEditor.getState().revealing) return;
    useEditor.getState().folderRevealed();
    button.current?.scrollIntoView?.({ block: "nearest" });
    // Not out of a dialog over the tree (New folder, still open on a name that exists): it keeps the focus.
    const top = topDialog();
    if (!top || top.contains(button.current)) button.current?.focus();
  }, [selected]);
  const chevron = <ChevronRight size={14} aria-hidden className={`flex-none text-dim transition-transform ${open ? "rotate-90" : ""}`} />;
  return (
    <button
      ref={button}
      type="button"
      data-tree-row
      aria-expanded={open}
      aria-current={selected ? "true" : undefined}
      onClick={onToggle}
      {...truncated}
      data-special={special || undefined}
      className={`${rowClass} pl-1.5 font-medium ${selected ? "bg-accent/15 text-accent-text" : special ? "text-accent-text" : "text-text-body"}`}
    >
      {chevron}
      <Folder size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
      <span ref={ref} className="min-w-0 flex-1 truncate">{folder.name}</span>
      {unpublishable && <UnpublishableMark />}
      <span className="flex-none font-mono text-[0.6875rem] text-dim">
        {count}
        <span className="sr-only">{` ${t("shell.treeDrawer.itemsWord", { count })}`}</span>
      </span>
    </button>
  );
}

/**
 * The row that folds the app's own folders away (ADR 0145): at the top of the tree, with how many of them the vault
 * has, and those folders one step in beneath it while it is open.
 */
function SpecialFoldersButton({ count, open, onToggle }: { count: number; open: boolean; onToggle(): void }) {
  const { t } = useTranslation();
  return (
    <button type="button" data-tree-row aria-expanded={open} onClick={onToggle} className={`${rowClass} pl-1.5 font-medium text-accent-text`}>
      <ChevronRight size={14} aria-hidden className={`flex-none text-dim transition-transform ${open ? "rotate-90" : ""}`} />
      <FolderCog size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
      <span className="min-w-0 truncate">{t("shell.treeDrawer.specialFolders")}</span>
      <span className="flex-none font-mono text-[0.6875rem] text-dim">({count})</span>
    </button>
  );
}

/**
 * A note's entry shows the title, an attachment's its name with the icon of its kind; when that is cut off, the path
 * is what the tooltip tells (the title alone may repeat).
 */
/** Opens the Flag dialog for a note, or, with a flag (`null` for No flag), sets it. */
export type OnFlag = (path: string, flag?: FlagName | null) => void;

/**
 * Move to trash, without asking and with Undo (UX package spec §0.5); a published note asks first, as the trash can't
 * give its link back, and so has the ellipsis (§0.3).
 */
export const trashItem = (asks: boolean, onSelect: () => void, place: Place): MenuItem => entry("file.trash", onSelect, { in: place, ...(asks ? { label: i18n.t("shell.treeDrawer.trashAsks") } : {}) });

/** What a file row's "Delete" opens: a note's dialog, or an attachment's at the version the tree shows. */
export type DeleteSubject = { kind: "note"; path: string } | { kind: "attachment"; path: string; version: string };

/** A sheet of the vault's that opens over the tree: from its menu, or the archive from its entry below the tree. */
export type { VaultSheet } from "./vaultMenu";

/**
 * The menu of a note or attachment, which copying gives entries at any level. An attachment moves as one (its extension
 * kept); one without a version, which the server's deletion needs, can't be deleted from here.
 */
function FileMenu({
  row,
  names,
  vault,
  level,
  publishing,
  copy,
  say,
  onCopyItem,
  onMove,
  onDelete,
  onDate,
  onRemoveDate,
  onTask,
  onFlag,
  onOpenBeside,
  onOpenInTab,
  onGraph,
}: {
  row: Extract<Row, { kind: "note" }>;
  names: NoteNames | undefined;
  /** The file's vault, as the list has it: its read-only marks hold the file too. */
  vault: VaultView | undefined;
  level: Level;
  publishing: Publishing | null;
  copy(text: string): void;
  /** A line under the tree: what a switch did. */
  say(text: string): void;
  onCopyItem(item: CopiedItem): void;
  onMove(subject: MoveSubject): void;
  onDelete(subject: DeleteSubject): void;
  onDate?: (path: string) => void;
  onRemoveDate(path: string): void;
  onTask(path: string, task: boolean): void;
  onFlag?: OnFlag;
  /** From 1280 px on: opens the note in the split view's right pane. */
  onOpenBeside?: (path: string) => void;
  /** From the laptop width on: opens the note in a new tab (ADR 0138). */
  onOpenInTab?: (path: string) => void;
  onGraph?: (path: string) => void;
}) {
  const { t } = useTranslation();
  const note = row.fileKind === "note";
  const { path, version } = row;
  // A read-only mark (ADR 0147) leaves Rename and Move to trash in the menu, disabled, with whose mark it is; the
  // vault's own mark makes the level read, which offers neither.
  const marks = marksOf(vault, row);
  const marked = isMarked(marks) ? markSentence(marks, vaultOf(path)) : null;
  const changes = mayChange(level, path);
  const guarded = (items: MenuItem[]) => (marked ? items.map((item) => ({ ...item, disabled: true, title: marked })) : items);
  // An article's text is its source's (mount vaults design §3.3): nothing that writes into it, a flag or a date say.
  const writes = changes && !marked && !row.source;
  // Offline, it isn't moved, renamed or trashed: the server relinks it at once when it is (external notes design §6).
  const moves = row.source ? t("external.movesNeedConnection") : true;
  const setReadOnly = useSetReadOnly();
  const notForAi = notForAiOf(row);
  const hidden = notForAi.mine || notForAi.owner;
  const setNotForAi = useSetNotForAi();
  // Not while the note is being named from its heading: a name given by hand must not lose that race.
  const renaming = useEditor((s) => s.renaming.includes(path));
  const driveWrites = useDriveWrites(vault) && !marked;
  // Whether the note has a date is asked for once its menu opens, not for every note in the tree.
  const [asked, setAsked] = useState(false);
  const dated = useNoteEntry(note ? path : null, asked && changes && !!onDate);
  // The blocks of UX package spec §1: open, copy, organise, publish, and Move to trash last, alone and in red.
  const items: MenuItem[] = [
    ...(note && onOpenInTab ? [entry("note.open-in-tab", () => onOpenInTab(path))] : []),
    ...(note && onOpenBeside ? [entry("note.open-beside", () => onOpenBeside(path))] : []),
    ...(note && onGraph ? [entry("note.graph", () => onGraph(path))] : []),
    entry("file.copy", () => onCopyItem({ kind: note ? "note" : "attachment", path })),
    ...copyItems(path, names, note, vault?.id, copy),
    ...(changes && !renaming ? guarded([entry("file.rename", () => onMove({ kind: note ? "note" : "attachment", path }), { in: "tree", needsConnection: moves })]) : []),
    ...(writes && note && onFlag && flaggable(path) ? [flagItem(row.flag, (flag) => onFlag(path, flag), () => onFlag(path))] : []),
    ...(writes && note && onDate ? calendarItems(path, dated, onDate, onRemoveDate, onTask) : []),
    ...(writes && note && handoffable(path) ? [entry("note.handoff", () => openHandoff(path), { needsConnection: true })] : []),
    // Her own mark, a switch (ADR 0147); the owner's or the vault's shows on and locked.
    ...(vault && !vault.pending && (atLeast(roleOf(vault), "write") || !!marked)
      ? [
          entry("file.read-only", () => setReadOnly.mutate({ path, readOnly: !marks.mine }, { onSuccess: (view) => say(t(view.readOnlyMine ? "api.protection.marked" : "api.protection.cleared")), onError: (error) => say(errorText(error)) }), {
            checked: !!marked,
            disabled: setReadOnly.isPending || (!marks.mine && !!marked),
            title: marked ?? undefined,
            needsConnection: true,
          }),
        ]
      : []),
    // Her own Not for AI mark (ADR 0148), a switch; the owner's shows on and locked.
    ...(vault && !vault.pending && (atLeast(roleOf(vault), "write") || hidden)
      ? [
          entry("file.not-for-ai", () => setNotForAi.mutate({ path, notForAi: !notForAi.mine }, { onSuccess: (view) => say(t(view.notForAiMine ? "api.protection.notForAi.marked" : "api.protection.notForAi.cleared")), onError: (error) => say(errorText(error)) }), {
            checked: hidden,
            disabled: setNotForAi.isPending || (!notForAi.mine && hidden),
            title: notForAiSentence(notForAi, vault),
            needsConnection: true,
          }),
        ]
      : []),
    ...(isDrive(vault) ? driveItems(path, driveWrites) : []),
    // An attachment can be marked too: a copy that holds it is then withdrawn (publish spec §3.6).
    ...entriesOf(publishing, path, note),
    ...(!changes
      ? []
      : note
        ? guarded([{ ...trashItem(!!publishing?.published?.includes(path), () => onDelete({ kind: "note", path }), "tree"), ...(row.source ? { needsConnection: moves } : {}) }])
        : guarded([{ ...trashItem(false, () => version && onDelete({ kind: "attachment", path, version }), "tree"), disabled: !version, needsConnection: true }])),
  ];
  return (
    <Menu label={t("shell.treeTools.actionsFor", { vault: titleOf(path) })} items={items} placement="below" className={menuButtonClass} onOpen={() => setAsked(true)}>
      <Ellipsis size={18} aria-hidden />
    </Menu>
  );
}

/** The quieter mark's words, for the note open in the split view's other pane. */
const otherPaneId = "tree-other-pane";

/**
 * A note's row: the current note (the focused pane's) marked with a fill; the note in the split view's other pane
 * (`other`) with an outline only, described as such. An external note (`source`, its source's type) in the sources'
 * colour with their letter beside it, W or Z, so colour isn't the only sign (mount vaults design §7.5, Zotero items
 * design §7.2); a Zotero item's PDF beneath its note in the sources' colour too.
 */
function NoteButton({ path, fileKind, flag, current, other = false, query = false, unpublishable, locked = false, hidden = false, source = null, sourced = false, onOpen }: { path: string; fileKind: FileKind; flag?: string | null; current: boolean; other?: boolean; query?: boolean; unpublishable: boolean; locked?: boolean; hidden?: boolean; source?: string | null; sourced?: boolean; onOpen(): void }) {
  const { t } = useTranslation();
  const { ref, ...truncated } = useTruncated<HTMLSpanElement>(path);
  // A query note or `.base` file has a small table for its icon (5.7, Q3).
  const Icon = query ? Table2 : fileIcon(path, fileKind);
  const quiet = other && !current;
  return (
    <button
      type="button"
      data-opens-note
      data-tree-row
      aria-current={current ? "page" : undefined}
      aria-describedby={quiet ? otherPaneId : undefined}
      onClick={onOpen}
      data-file-kind={fileKind}
      data-query={query || undefined}
      aria-label={query ? t("shell.treeDrawer.query", { title: titleOf(path) }) : undefined}
      {...truncated}
      className={`${rowClass} pl-[1.375rem] ${current ? "bg-accent/15" : quiet ? "outline-1 -outline-offset-1 outline-accent/60" : ""} ${source || sourced ? "text-kind-source" : current ? "text-accent-text" : "text-text-body"}`}
    >
      <Icon size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
      <span ref={ref} className="min-w-0 flex-1 truncate">{titleOf(path)}</span>
      {source && <SourceMark type={source} />}
      <FlagIcon flag={flag} size={14} />
      {unpublishable && <UnpublishableMark />}
      {/* Its own read-only mark (ADR 0147); the vault's shows in the vault's menu. */}
      {locked && (
        <span title={t("api.protection.readOnly")} className="flex-none text-muted">
          <Lock size={14} aria-hidden />
          <span className="sr-only">{t("api.protection.readOnly")}</span>
        </span>
      )}
      {/* Its Not for AI mark (ADR 0148): agents neither see nor change it. */}
      {hidden && (
        <span title={t("api.protection.notForAi.label")} className="flex-none text-muted">
          <BotOff size={14} aria-hidden />
          <span className="sr-only">{t("api.protection.notForAi.label")}</span>
        </span>
      )}
    </button>
  );
}

/** The archive's entry at the bottom of the tree, dimmed: what it holds is put away, yet it takes space. */
function ArchiveEntry({ files, bytes, onOpen }: { files: number; bytes: number; onOpen(): void }) {
  const { t } = useTranslation();
  return (
    <button type="button" data-tree-row onClick={onOpen} className={`${rowClass} mt-1 w-full pl-[1.375rem] text-muted`}>
      <Archive size={18} strokeWidth={1.8} aria-hidden className="flex-none text-dim" />
      <span className="min-w-0 flex-1 truncate">
        {t("shell.treeDrawer.archive", { count: files, n: files.toLocaleString(formatLocale()), size: storageText(bytes) })}
      </span>
    </button>
  );
}

/**
 * One of the vault's views above the tree (views in the editor area spec): a row with its icon on the left, set apart
 * from the notes by its weight, and marked while its view is shown. Offline it stays, dimmed, with the reason as its
 * title: the views need a connection.
 */
function ViewEntry({ icon: Icon, label, current, offline, disabled = false, badge, onOpen }: { icon: typeof Plus; label: string; current: boolean; offline: boolean; disabled?: boolean; badge?: { count: number; overdue: boolean }; onOpen(): void }) {
  const badgeId = useId();
  const counted = !!badge && badge.count > 0;
  return (
    <button
      type="button"
      data-tree-row
      // The name says what it opens; the badge is its description.
      aria-label={label}
      aria-describedby={counted ? badgeId : undefined}
      aria-current={current ? "page" : undefined}
      disabled={offline || disabled}
      title={offline ? NEEDS_CONNECTION : undefined}
      onClick={onOpen}
      className={`${rowClass} w-full pl-[1.375rem] font-medium disabled:opacity-40 ${current ? "bg-accent/15 text-accent-text" : "text-text-body"}`}
    >
      <Icon size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {counted && <Badge id={badgeId} count={badge.count} overdue={badge.overdue} />}
    </button>
  );
}

function AccountRow({ fold }: { fold?: { open: boolean; onToggle(): void } }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // The drawer's state outlives the page: left open, it would be open again on the way back to the notes.
  const close = () => useEditor.getState().setOverlay("none");
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const badge = useBadge();
  const legal = useLegal() != null;
  const offline = useOffline();
  // An admin's open access requests, a count on Settings that leads to them; nothing for anyone else, or at none.
  const requests = useAccessRequests(useIsAdmin() === true && !offline).data?.requests.length ?? 0;

  const [waitingAsk, setWaitingAsk] = useState<number | null>(null);

  /**
   * The open editor saves first; text it can't save (a conflict, a failure) is given up only when the user says so.
   * Changes waiting for the offline copy upload first online; offline they stay sealed, or go with the copy as the
   * user says (offline mode design §3a), and the server hears of the sign-out once the device is back online.
   */
  const signOut = async (anyway = false, copy?: "keep" | "remove") => {
    setAsking(false);
    setFailed(false);
    setWaitingAsk(null);
    const save = useEditor.getState().beforeRead;
    // No read of the note afterwards: it would race the DELETE below, and a 401 for it would report a lost session.
    if (!anyway && save && !(await save({ reread: false }))) return setAsking(true);
    if (copy === undefined && !useOfflineMode.getState().offline) await uploaded(30_000);
    const { offline, waiting } = useOfflineMode.getState();
    if (copy === undefined && waiting > 0) return setWaitingAsk(waiting);
    let notice: string | null = null;
    // Forgotten before the copy locks: with the copy open, the note is kept there.
    const forget = () => forgetLastNote(useSession.getState().user?.id);
    if (offline) {
      await forget();
      // Said only where the mark was kept: without it, the session ends by its own limits.
      if (await signOutOffline(copy === "remove")) notice = PENDING_NOTICE;
    } else {
      try {
        const { response } = await api.DELETE("/api/session");
        // A 401: the session had ended already, and the app is on its way to sign-in.
        if (!response.ok && response.status !== 401) return setFailed(true);
      } catch {
        return setFailed(true);
      }
      await forget();
      if (copy === "remove") await useOfflineCopy.getState().mirror?.remove();
      else await lockEverywhere();
      useOfflineCopy.getState().clear();
    }
    useEditor.getState().reset();
    useSession.getState().signOut();
    if (notice !== null) useSession.setState({ notice });
    // The cache goes on the sign-in page: cleared here, the shell still shown would ask for the session again.
    navigate("/signin", { replace: true });
  };

  const link = "flex min-h-11 items-center gap-2 rounded-[8px] px-2 text-sm text-text-body hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent aria-disabled:opacity-40";
  // Offline, the pages that need a connection keep their place, dimmed, with the reason (offline mode design §3a); a
  // link can't be disabled, so it goes nowhere then. Settings stays, opening on This device, which works offline.
  const reach = offline ? { "aria-disabled": true, title: NEEDS_CONNECTION, onClick: (e: MouseEvent) => e.preventDefault() } : { onClick: close };
  // Domain decides where a function lives, frequency only how it is reached (ADR 0048): What's on is a shortcut
  // to its tab in Me, not a home of its own; Recent changes under it, as both span every vault (UX package spec §7);
  // a divider, then Me and Settings; what is used least sits in the row at the bottom, without a heading.
  const pill = requests > 0 && (
    <span className="inline-flex h-5 min-w-5 flex-none items-center justify-center rounded-full border border-line bg-surface-2 px-1.5 text-xs font-semibold tabular-nums text-text">
      <span aria-hidden>{requests > 99 ? "99+" : requests}</span>
      <span className="sr-only">{t("shell.account.accessRequests", { count: requests, n: requests.toLocaleString(formatLocale()) })}</span>
    </span>
  );
  const links = (
    <>
      <Link to="/me/whats-on" {...reach} className={link}>
        <CalendarClock size={16} aria-hidden className="text-muted" />
        <span className="flex-1">{t("shell.account.whatsOn")}</span>
        <Badge count={badge.count} overdue={badge.overdue} />
      </Link>
      <Link to="/recent" {...reach} className={link}>
        <Clock size={16} aria-hidden className="text-muted" />
        {t("shell.account.recent")}
      </Link>
      <JobsLine className={link} onClick={close} />
      <Link to="/me/whats-on" {...reach} className={`${link} mt-1 border-t border-line`}>
        <CircleUserRound size={16} aria-hidden className="text-muted" />
        {t("shell.account.me")}
      </Link>
      <Link
        to={offline ? "/settings/this-device/overview" : requests > 0 ? "/settings/admin/access-requests" : "/settings/general/appearance"}
        onClick={close}
        className={link}
      >
        <Settings size={16} aria-hidden className="text-muted" />
        <span className="flex-1">{t("shell.account.settings")}</span>
        {pill}
      </Link>
    </>
  );
  // In the drawer, all but the bottom row is a section of its own, which shows the counts it holds while it is closed.
  return (
    <nav aria-label={t("shell.account.label")} className="flex flex-1 flex-col">
      {fold ? (
        <Fold
          label={t("shell.treeDrawer.sections.account")}
          {...fold}
          aside={
            <>
              <JobsDot />
              <Badge count={badge.count} overdue={badge.overdue} />
              {pill}
            </>
          }
        >
          <div className="flex flex-col px-3 pb-1">{links}</div>
        </Fold>
      ) : (
        links
      )}
      <div role="group" aria-label={t("shell.account.group")} className={`flex items-center border-t border-line pt-1 ${fold ? "mt-auto px-3" : "mt-1"}`}>
        {/* The keyboard's shortcuts for now; a manual later. It needs no connection. */}
        <Link to="/shortcuts" onClick={close} title={t("shell.account.shortcutsTitle", { keys: labelOf("shortcuts") })} className={link}>
          <CircleHelp size={16} aria-hidden className="text-muted" />
          {t("shell.account.help")}
        </Link>
        <Link to="/console" {...reach} {...(offline ? {} : { title: t("shell.account.consoleTitle", { keys: labelOf("console") }) })} className={link}>
          <SquareTerminal size={16} aria-hidden className="text-muted" />
          {t("shell.account.console")}
        </Link>
        {/* The imprint and the privacy statement, always two taps away (ADR 0092): an icon in this row, no line of its own. */}
        {legal && (
          <Link to="/settings/about/legal" {...reach} aria-label={t("legal.title")} title={t("legal.title")} className={link}>
            <Scale size={16} aria-hidden className="text-muted" />
          </Link>
        )}
        <button type="button" onClick={() => void signOut()} className={`${link} ml-auto`}>
          <LogOut size={16} aria-hidden className="text-muted" />
          {t("shell.account.signOut")}
        </button>
      </div>
      {failed && (
        <p role="alert" className="w-full px-2 pb-1 text-sm text-text">
          {t("shell.account.signOutFailed")}
        </p>
      )}
      {waitingAsk !== null && <SignOutDialog waiting={waitingAsk} onStay={() => setWaitingAsk(null)} onSignOut={(remove) => void signOut(true, remove ? "remove" : "keep")} />}
      {asking && (
        <LeaveDialog
          id="sign-out-unsaved"
          title={t("shell.account.unsavedTitle")}
          text={t("shell.account.unsavedText")}
          leaveLabel={t("shell.account.signOutAnyway")}
          onStay={() => setAsking(false)}
          onLeave={() => void signOut(true)}
        />
      )}
    </nav>
  );
}

/**
 * One of the drawer's sections, which take turns (mobile sidebar accordion): its header, and below it what it holds
 * while it is open. Hidden rather than gone when closed, so the tree keeps its place and its reveal.
 */
function Fold({ label, open, onToggle, grow = false, aside, children }: { label: string; open: boolean; onToggle(): void; grow?: boolean; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <div className={`flex flex-col border-t border-line ${open && grow ? "min-h-0 flex-1" : "flex-none"}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="flex min-h-11 flex-none items-center gap-2 px-3 text-left text-[0.8125rem] font-semibold text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <ChevronRight size={16} aria-hidden className={`flex-none text-muted transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        <span className="flex-1">{label}</span>
        {!open && aside}
      </button>
      <div id={id} hidden={!open} className={grow ? "flex min-h-0 flex-1 flex-col" : ""}>
        {children}
      </div>
    </div>
  );
}

/** What the drawer adds around the tree below the desktop breakpoint: a modal dialog with a focus trap, and the scrim. */
function DrawerFrame({ style, className, children, after }: { style: CSSProperties; className: string; children: ReactNode; after: ReactNode }) {
  const { t } = useTranslation();
  const close = () => useEditor.getState().setOverlay("none");
  const dialog = useDialog<HTMLDivElement>(close);
  return (
    <div className="absolute inset-0 z-20 flex">
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={t("shell.treeDrawer.fileTree")} data-drawer style={style} className={`k-drawer w-[19.875rem] max-w-[85%] md:w-(--sidebar-width) md:max-w-none ${className}`}>
        {children}
      </div>
      <button type="button" aria-label={t("shell.treeDrawer.closeFileTree")} onClick={close} className="flex-1 bg-black/55" />
      {after}
    </div>
  );
}

/**
 * The tree from the left: the active vault's tree, then the vault switcher and the account row at the bottom. A dimmed
 * entry below the tree opens its archive (`onVaultSheet`), which the tree leaves out, as a sheet over it. Below the
 * desktop breakpoint a drawer over the note, which a note opened from it closes; from there on (`docked`) a sidebar
 * beside the note that stays open and is no dialog, so the focus moves freely between it and the note.
 */
export default function TreeDrawer(props: {
  docked?: boolean;
  /** Docked only: collapsed, yet kept in the page, so the top bar's button has something to control. */
  hidden?: boolean;
  onNewNote(folder: string): void;
  onNewFromTemplate(folder: string): void;
  onNewFolder(parent: string): void;
  onNewVault(): void;
  onMove(subject: MoveSubject): void;
  onDelete(subject: DeleteSubject): void;
  onVaultSheet(sheet: VaultSheet): void;
  /** Add to calendar… and Edit date… of a note's menu. */
  onDate?: (path: string) => void;
  /** A note menu's Flag. */
  onFlag?: OnFlag;
  onGraph?: (path: string) => void;
}) {
  const { docked = false, hidden = false, onNewNote, onNewFromTemplate, onNewFolder, onNewVault, onMove, onDelete, onVaultSheet, onDate, onFlag, onGraph } = props;
  const { t } = useTranslation();
  // Picked: docked beside the editor, the tree isn't rendered again for every key typed (`live`).
  const { activeVault, currentPath, expandedFolders, selectedFolder, toggleFolder, setOverlay } = useEditor(
    useShallow(({ activeVault, currentPath, expandedFolders, selectedFolder, toggleFolder, setOverlay }) => ({ activeVault, currentPath, expandedFolders, selectedFolder, toggleFolder, setOverlay })),
  );
  // The split view is there from 1280 px on: its other pane's note, and Open beside.
  const wide = useWide();
  const otherPath = useEditor((s) => (wide && s.panes.right ? s.panes[s.focused === "left" ? "right" : "left"]!.path : null));
  const openNote = useOpenNote();
  const tree = useTree(activeVault);
  const queryList = useQueryList(useMemo(() => (activeVault ? [activeVault] : []), [activeVault]));
  const queryPaths = useMemo(() => new Set(queryList?.map((q) => q.path)), [queryList]);
  // Offline the tree is the copy's. Where it has none (a vault not kept here, a discreet one too), the entries read
  // online before would lead nowhere: its line stands alone.
  const offline = useOffline();
  const notKept = offline && tree.isError;
  const navigate = useNavigate();
  const vaults = useVaults();
  const [askingPin, setAskingPin] = useState(false);
  const sidebar = usePaneWidth(sidebarPane);
  const [resizing, setResizing] = useState(false);
  const active = vaults.data?.find((v) => v.name === activeVault);
  const keepOffline = useKeepOffline(active?.id);
  const watch = useWatchItem();
  // Offline after a reload, before the list is in, what the copy knows of the vault (`useLevel`), as the note's menu.
  const level = useLevel(activeVault);
  const trashFolder = useTrashFolder();
  // Her own vault's alone: a member is told nothing of marks, nor offered publishing (publish spec §3.10).
  // Nor a drive's: nothing of it is published or marked (WebDAV drives design §6.1, §7).
  const ownVault = !!active && active.owner == null && roleOf(active) === "owner" && !isDrive(active);
  const publishEnabled = usePublishEnabled();
  const publications = usePublications(activeVault ?? "", ownVault && !!activeVault);
  const published = publications.data?.publications.map((p) => p.path);
  const marking = useMarking(published);
  // Said here, not over the note: the drawer covers that on a phone.
  const copied = useCopied("mx-[1.125rem] mb-2.5");
  const removeDate = useRemoveFromCalendar(copied.say);
  const switchTask = useTaskSwitch(copied.say);
  // Counted once per tree, not once per row: what makes a bare name unique for Copy link.
  // An article's pictures lie in its source's folder: shown in the article, not here.
  const visibleRoot = useMemo(() => tree.data && withoutSourceFolders(tree.data.root), [tree.data]);
  const names = useMemo(() => visibleRoot && noteNames(visibleRoot), [visibleRoot]);
  // The tree's search and order (spec §3): the rows of what the search finds, in the order chosen. While it finds,
  // every folder on the way is open; one closed by hand stays closed until the words or the flag change.
  const [search, setSearch] = useState<TreeSearch | null>(null);
  // In the drawer one section is open at a time, Files whenever it opens (mobile sidebar accordion); docked, all are.
  const [fold, setFold] = useState<"views" | "files" | "account" | null>("files");
  const foldOf = (section: "views" | "files" | "account") => ({ open: fold === section, onToggle: () => setFold(fold === section ? null : section) });
  const [order, setOrder] = useTreeOrder(activeVault);
  // Find by name looks in one vault: another one, or this one hidden, starts it closed.
  useEffect(() => setSearch(null), [activeVault]);
  const finding = !!search && (search.words.trim() !== "" || search.flag !== null);
  const found = useMemo(() => (visibleRoot && finding ? filterTree(visibleRoot, search.words, search.flag) : null), [visibleRoot, finding, search?.words, search?.flag]);
  const hasBoard = !!(activeVault && tree.data && findFolder(tree.data.root, `/${activeVault}/Board`)?.notes.some((n) => n.name === "Board.md"));
  // The folders the app itself uses, at the vault's top: they stand out a little from the person's own, and stay at the
  // top of the tree in every order, in the order of the views above it (Calendar, Board), then Templates and Prompts,
  // the prompts of the AI actions (1.1.0), shown to writers from the start, before anyone makes it.
  const specialFolders = useMemo(
    () => (activeVault ? [`/${activeVault}/Calendar`, ...(hasBoard ? [`/${activeVault}/Board`] : []), templatesFolder(activeVault), promptsFolder(activeVault)] : []),
    [activeVault, hasBoard],
  );
  const special = new Set(specialFolders);
  const shownRoot = useMemo(
    () =>
      visibleRoot &&
      orderTree(
        found?.root ?? (activeVault && atLeast(level, "write") && active?.kind !== "skills" ? withPrompts(visibleRoot, activeVault) : visibleRoot),
        order,
        specialFolders,
      ),
    [visibleRoot, found, order, specialFolders, activeVault, level, active?.kind],
  );
  // Folded under one row of their own, as this device last left them (ADR 0145); while finding, what is found in them
  // shows as it is. A note opened, revealed or a folder marked inside them unfolds them for now, as it opens the
  // folders on its way, without changing what the device keeps: only the row's own click does that.
  const [specialKept, keepSpecial] = useDeviceState(`tree:/${activeVault ?? ""}/#special`, false);
  const [specialShown, showSpecial] = useState(false);
  const specialOpen = specialKept || specialShown;
  const foldSpecial = () => {
    showSpecial(false);
    keepSpecial(!specialOpen);
  };
  const grouped = shownRoot && !finding ? shownRoot.folders.filter((f) => special.has(f.path)) : [];
  const ownRoot = shownRoot && grouped.length ? { ...shownRoot, folders: shownRoot.folders.filter((f) => !special.has(f.path)) } : shownRoot;
  const inSpecial = (path: string | null) => !!path && specialFolders.some((f) => path === f || path.startsWith(`${f}/`));
  useEffect(() => showSpecial(false), [activeVault]);
  useEffect(() => {
    if (inSpecial(currentPath) || inSpecial(selectedFolder)) showSpecial(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPath, selectedFolder]);
  const [shut, setShut] = useState<Record<string, boolean>>({});
  useEffect(() => setShut({}), [found]);
  const expanded = found ? Object.fromEntries([...found.open].filter((f) => !shut[f]).map((f) => [f, true])) : expandedFolders;
  const toggle = (folder: string) => (found ? setShut((s) => ({ ...s, [folder]: !s[folder] })) : toggleFolder(folder));
  const nothing = !!found && found.root.folders.length + found.root.notes.length === 0;
  const flagsInUse = useMemo(() => (visibleRoot ? usedFlags(visibleRoot) : []), [visibleRoot]);
  // New note and New folder go into the folder marked, else the open note's folder, else the vault's root.
  const placeFor = (root: string) =>
    selectedFolder && vaultOf(selectedFolder) === activeVault ? selectedFolder : currentPath && vaultOf(currentPath) === activeVault ? folderOf(currentPath) : root;
  // Reveal: the folders above the open note open, and its row comes into view with the focus, once it is drawn.
  const [revealTick, setRevealTick] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const reveal = (path: string) => {
    if (inSpecial(path)) showSpecial(true);
    useEditor.getState().revealNote(path);
    setRevealTick((n) => n + 1);
  };
  useEffect(() => {
    if (!revealTick) return;
    const row = listRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    row?.scrollIntoView?.({ block: "nearest" });
    row?.focus();
  }, [revealTick]);
  const [publishing, setPublishing] = useState<string | null>(null);
  // A dialog about a vault hidden again goes with it, as the shell's sheets do: the docked sidebar stays mounted.
  useEffect(
    () =>
      useDiscreet.subscribe((s, previous) => {
        if (s.gone === previous.gone && s.names === previous.names) return;
        setPublishing((path) => (path && goneVault(s, vaultOf(path)) ? null : path));
      }),
    [],
  );
  const publishingActions: Publishing | null = ownVault
    ? {
        marks: publications.data?.unpublishable,
        published,
        enabled: publishEnabled === true,
        vault: active,
        onPublish: setPublishing,
        onMark: marking.mark,
      }
    : null;
  const marks = ownVault ? publications.data?.unpublishable : undefined;
  const driveWrites = useDriveWrites(active);
  const driveTakes = useDriveFolders(active);
  // Take photo (spec §5): the camera's photo goes through the upload sheet at once, named after the moment it came back.
  const camera = useRef<HTMLInputElement>(null);
  const photoFolder = useRef<string | null>(null);
  // The camera can take its time: a photo that comes back after another vault was chosen, or its own hidden, is dropped.
  useEffect(() => {
    photoFolder.current = null;
  }, [activeVault]);
  const tookPhoto = (file: File | undefined) => {
    const folder = photoFolder.current;
    photoFolder.current = null;
    if (!file || !folder || goneVault(useDiscreet.getState(), vaultOf(folder))) return;
    const ext = extOf(file.type);
    const taken = new Set((tree.data && findFolder(tree.data.root, folder))?.notes.map((n) => n.name));
    // Another format (HEIC) keeps the camera's name, and the upload refuses it with its own sentence.
    const name = ext ? photoName(new Date(), ext, taken) : file.name;
    useEditor.getState().openUpload(folder, [{ path: name, file }], true);
  };
  // The tree's clipboard (ADR 0103): Copy keeps the item, Paste in a folder's or the vault's menu copies it there.
  const clip = useFileClipboard((s) => s.item);
  const pasting = usePaste();
  const copyItem = (item: CopiedItem) => {
    useFileClipboard.getState().copy(item);
    copied.say(t("shell.paste.copied", { name: shownName(item.path) }));
  };
  const paste = clip && {
    name: shownName(clip.path),
    into: (folder: string) =>
      pasting.mutate(
        { from: clip.kind === "folder" ? `${clip.path}/` : clip.path, folder },
        { onSuccess: (path) => copied.say(t("shell.paste.pasted", { name: shownName(path) })), onError: (error) => copied.say(errorText(error)) },
      ),
  };
  const offersSource = useOfferedSources().sources.length > 0;
  const offersWikipedia = useWikipediaAccount().data?.offered === true;
  const [updating, setUpdating] = useState<string | null>(null);
  const folderActions: FolderActions = {
    onNewNote,
    onNewFromTemplate,
    onNewFolder,
    onMove,
    onTrash: (folder) => void trashFolder(folder),
    onPhoto: (folder) => {
      photoFolder.current = folder;
      camera.current?.click();
    },
    onManuscript: (folder) => openView(manuscriptUrl(folder)),
    copy: copied.copy,
    level,
    publishing: publishingActions,
    keepOffline,
    onCopyItem: copyItem,
    paste,
    watch,
    uploads: driveTakes,
    addFrom: (folder) => offersSource && !inSkills(active, folder) && !isDrive(active),
    onUpdateArticles: offersWikipedia ? setUpdating : null,
  };
  // The views open in the editor area, as a note does: the drawer closes over them on a phone.
  const openView = (to: string) => {
    if (!docked) setOverlay("none");
    navigate(to);
  };
  const createBoard = useBoardAction(activeVault ?? "");
  // Which of this vault's views the shell shows: its entry is marked, and the open note's row is not.
  const calendarShown = useMatch("/calendar/:vault")?.params.vault === activeVault;
  const boardShown = useMatch("/board/:vault")?.params.vault === activeVault;
  const viewShown = calendarShown || boardShown;
  const openHistory = () => {
    if (!activeVault) return;
    setOverlay("none");
    navigate(historyUrl(activeVault));
  };
  // A Zotero item's PDF, folded away beneath its note by hand: open by default.
  const [foldedPdfs, setFoldedPdfs] = useState<Record<string, boolean>>({});
  /** A Zotero item's PDF opens on its own: its folder holds nothing else to page through. */
  const openPdf = (path: string) => {
    if (!docked) setOverlay("none");
    navigate(viewUrl(path), { state: { paths: [path] } satisfies LightboxState });
  };
  /** A note opens as the note; an attachment in the lightbox, which pages through its folder's attachments. */
  const openEntry = (path: string, fileKind: FileKind) => {
    if (!docked) setOverlay("none");
    if (fileKind === "note") return openNote(path);
    const folder = tree.data && findFolder(tree.data.root, folderOf(path));
    const paths = folder?.notes.filter((n) => fileKindOfEntry(n) !== "note").map((n) => n.path) ?? [path];
    navigate(viewUrl(path), { state: { paths } satisfies LightboxState });
  };
  // While the discreet vaults are shown, an amber frame around the sidebar (spec §3.7).
  const revealed = useRevealed();
  // The active vault's share of What's on, on its Calendar.
  const share = useBadge().vaults.get(activeVault ?? "");
  const vaultMenu = useVaultMenu(activeVault, {
    say: copied.say,
    // Only where the browser opens a camera: on a desktop it would open the file chooser, as Upload… does.
    photo: isPhone() ? folderActions.onPhoto : undefined,
  });

  // F2 and Del on a file's row, as in file managers (UX package spec §10.1): Rename or move… and Move to trash, where
  // its menu offers them. Not on the row's ⋯, whose keys are the menu's.
  const fileKeys = (e: React.KeyboardEvent<HTMLLIElement>, row: Extract<Row, { kind: "note" }>) => {
    if ((e.key !== "F2" && e.key !== "Delete") || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !(e.target as HTMLElement).hasAttribute("data-tree-row")) return;
    const note = row.fileKind === "note";
    if (e.key === "Delete" && driveWrites && !offline && !isMarked(marksOf(active, row))) {
      e.preventDefault();
      return showDriveDialog({ kind: "delete", path: row.path });
    }
    if (!mayChange(level, row.path) || (offline && (e.key === "F2" || !note || row.source))) return;
    e.preventDefault();
    if (e.key === "F2") {
      if (!useEditor.getState().renaming.includes(row.path)) onMove({ kind: note ? "note" : "attachment", path: row.path });
    } else if (note) onDelete({ kind: "note", path: row.path });
    else if (row.version) onDelete({ kind: "attachment", path: row.path, version: row.version });
  };

  // Calendar, Tasks and the board: atop the tree when docked, a section of their own in the drawer.
  // A drive has none of them: its files are read, not planned (WebDAV drives design §6.1).
  const drive = isDrive(active);
  const views = tree.data && activeVault && !notKept && !finding && !drive && (
    <div className={`flex flex-col ${docked ? "mb-1 border-b border-line pb-1" : "px-2 pb-1"}`}>
      <ViewEntry
        icon={CalendarDays}
        label={t("commands.vault.calendar")}
        current={calendarShown}
        offline={offline}
        badge={share}
        onOpen={() => openView(calendarUrl(activeVault))}
      />
      {/* The vault's tasks: Me › Tasks with this vault chosen (tasks design §6). */}
      <ViewEntry
        icon={SquareCheck}
        label={t("tasks.page.title")}
        current={false}
        offline={offline}
        onOpen={() => openView(`/me/tasks?vault=${encodeURIComponent(activeVault)}`)}
      />
      {hasBoard ? (
        <ViewEntry icon={SquareKanban} label={t("commands.vault.board")} current={boardShown} offline={offline} onOpen={() => openView(boardUrl(activeVault))} />
      ) : (
        atLeast(level, "maintain") && (
          <ViewEntry
            icon={Plus}
            label={t("board.page.create")}
            current={false}
            offline={offline}
            disabled={createBoard.isPending}
            onOpen={() =>
              createBoard.mutate({ kind: "create" }, { onSuccess: () => openView(boardUrl(activeVault)), onError: (error) => copied.say(errorText(error)) })
            }
          />
        )
      )}
    </div>
  );
  // The tree itself: the drawer's Files.
  const list = (
    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-1 [scrollbar-width:none]">
      {tree.isError && <p className="px-2.5 text-sm text-muted">{errorText(tree.error)}</p>}
      {otherPath && (
        <span id={otherPaneId} hidden>
          {t("shell.treeDrawer.otherPane")}
        </span>
      )}
      {docked && views}
      {drive && activeVault && <DriveStatus vault={activeVault} />}
      {ownRoot && !notKept && (
        <ul>
          {grouped.length > 0 && (
            <li className="flex items-center">
              <SpecialFoldersButton count={grouped.length} open={specialOpen} onToggle={foldSpecial} />
            </li>
          )}
          {[...(grouped.length && specialOpen ? rows({ ...ownRoot, folders: grouped, notes: [] }, expanded, 1, foldedPdfs) : []), ...rows(ownRoot, expanded, 0, foldedPdfs)].map((row) => (
            <li
              key={row.kind === "folder" ? row.folder.path : row.path}
              className="flex items-center"
              style={{ paddingLeft: row.depth * 18 }}
              onKeyDown={row.kind === "note" && !row.of ? (e) => fileKeys(e, row) : undefined}
            >
              {row.kind === "folder" ? (
                <>
                  <FolderButton
                    folder={row.folder}
                    count={row.count}
                    open={row.open}
                    selected={row.folder.path === selectedFolder}
                    unpublishable={!!marks?.includes(row.folder.path)}
                    special={special.has(row.folder.path)}
                    onToggle={() => toggle(row.folder.path)}
                  />
                  <FolderMenu folder={row.folder} {...folderActions} />
                </>
              ) : (
                <>
                  <NoteButton
                    path={row.path}
                    fileKind={row.fileKind}
                    flag={row.flag}
                    current={row.path === currentPath && !viewShown}
                    other={row.path === otherPath}
                    query={isBaseFile(row.path) || queryPaths.has(row.path)}
                    unpublishable={!!marks?.includes(row.path)}
                    locked={!!(row.readOnlyMine || row.readOnlyOwner)}
                    hidden={!!(row.notForAiMine || row.notForAiOwner)}
                    source={row.source ? (row.external ?? "wikipedia") : null}
                    sourced={!!row.of}
                    onOpen={() => (row.of ? openPdf(row.path) : openEntry(row.path, row.fileKind))}
                  />
                  {row.pdf && (
                    <button
                      type="button"
                      aria-label={t("external.zotero.item.pdfOf", { name: titleOf(row.path) })}
                      aria-expanded={row.pdfOpen}
                      onClick={() => setFoldedPdfs((f) => ({ ...f, [row.path]: !f[row.path] }))}
                      className={menuButtonClass}
                    >
                      <ChevronRight size={16} aria-hidden className={`transition-transform ${row.pdfOpen ? "rotate-90" : ""}`} />
                    </button>
                  )}
                  {!row.of && <FileMenu row={row} names={names} vault={active} level={level} publishing={publishingActions} copy={copied.copy} say={copied.say} onCopyItem={copyItem} onMove={onMove} onDelete={onDelete} onDate={onDate} onRemoveDate={removeDate} onTask={switchTask} onFlag={onFlag} onGraph={onGraph} onOpenBeside={wide ? (path) => openNote(path, { side: "right" }) : undefined} onOpenInTab={docked ? (path) => openInNewTab(navigate, path) : undefined} />}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {visibleRoot && !notKept && !found && visibleRoot.folders.length + visibleRoot.notes.length === 0 && (
        <p className="px-2.5 py-2 text-sm text-muted">{t(atLeast(level, "write") ? "shell.treeDrawer.emptyWrite" : "shell.treeDrawer.empty")}</p>
      )}
      {!!tree.data?.damaged && !notKept && (
        <p className="px-2.5 py-2 text-sm text-muted">
          {t("shell.treeDrawer.damaged", { count: tree.data.damaged, n: tree.data.damaged.toLocaleString(formatLocale()) })}
        </p>
      )}
      {tree.data?.archive && activeVault && !notKept && !found && (
        <ArchiveEntry files={Number(tree.data.archive.files)} bytes={Number(tree.data.archive.bytes)} onOpen={() => onVaultSheet({ kind: "archive", vault: activeVault })} />
      )}
    </div>
  );
  const style = { "--sidebar-width": `${sidebar.width}px` } as CSSProperties;
  const className = `relative flex h-full flex-col border-r border-line bg-surface ${resizing ? "select-none" : ""}`;
  // `data-autofocus` is for the drawer, a dialog that takes the focus in; the docked sidebar is a landmark beside the note.
  const panel = (
    <>
      <div className="flex flex-none flex-col gap-2 px-3 pt-3 pb-2">
        {revealed && <DiscreetPill />}
        <VaultSwitcher
          sharedBy={active?.owner != null ? ownerLabel(active) : undefined}
          autoFocus={!docked}
          onNewVault={onNewVault}
          onRename={vaultMenu.openMember}
          onMoreVaults={() => setAskingPin(true)}
        />
      </div>
      {vaultMenu.error != null && (
        <div className="flex-none px-[1.125rem] pb-2.5">
          <FormError>{typeof vaultMenu.error === "string" ? vaultMenu.error : errorText(vaultMenu.error)}</FormError>
        </div>
      )}
      {marking.error && (
        <div className="flex-none px-[1.125rem] pb-2.5">
          <FormError>{errorText(marking.error)}</FormError>
        </div>
      )}
      {copied.status}
      {tree.data && activeVault && !notKept && (
        <TreeTools
          vault={activeVault}
          writes={atLeast(level, "write")}
          onNewNote={() => onNewNote(placeFor(tree.data.root.path))}
          onNewFolder={() => onNewFolder(placeFor(tree.data.root.path))}
          onReveal={
            currentPath && vaultOf(currentPath) === activeVault
              ? () => {
                  setFold("files");
                  reveal(currentPath);
                }
              : null
          }
          onCollapse={() => useEditor.getState().collapseFolders()}
          onHistory={openHistory}
          menu={[...(paste && atLeast(level, "write") ? [pasteItem(paste, tree.data.root.path)] : []), ...vaultMenu.items]}
          flags={flagsInUse}
          search={search}
          onSearch={(next) => {
            if (next) setFold("files");
            setSearch(next);
          }}
          order={order}
          onOrder={setOrder}
          nothing={nothing}
        />
      )}

      {!docked && views && (
        <Fold label={t("shell.treeDrawer.sections.views")} {...foldOf("views")} aside={share && <Badge count={share.count} overdue={share.overdue} />}>
          {views}
        </Fold>
      )}
      {docked ? (
        list
      ) : (
        <Fold label={t("shell.treeDrawer.sections.files")} grow {...foldOf("files")}>
          {list}
        </Fold>
      )}
      {docked ? (
        <div className="flex flex-none flex-col gap-2.5 border-t border-line px-3 pt-3 pb-[max(20px,env(safe-area-inset-bottom))]">
          <AccountRow />
        </div>
      ) : (
        // With Files closed, the bottom row still keeps to the bottom.
        <div className={`flex flex-col pb-[max(20px,env(safe-area-inset-bottom))] ${fold === "files" ? "flex-none" : "min-h-0 flex-1"}`}>
          <AccountRow fold={foldOf("account")} />
        </div>
      )}
      {revealed && <DiscreetFrame />}
      {/* Last in the tab order: the tree and its controls come first. */}
      <ResizeHandle pane={sidebar} edge="right" label={t("shell.treeDrawer.resize")} onDragging={setResizing} />
    </>
  );
  // Outside the sidebar's box, which would otherwise hold them: they cover the whole shell, docked or not.
  const dialogs = (
    <>
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          tookPhoto(e.target.files?.[0]);
          // Cleared, so that the next photo is a change even when the camera gives the same file name again.
          e.target.value = "";
        }}
      />
      {vaultMenu.dialogs}
      {askingPin && (
        <PinDialog
          onClose={() => setAskingPin(false)}
          onSettings={() => {
            setAskingPin(false);
            setOverlay("none");
          }}
        />
      )}
      {marking.question}
      {updating && <UpdateAll folder={updating} onClose={() => setUpdating(null)} />}
      {publishing && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setPublishing(null)} />}>
          <Suspense>
            <PublishDialog path={publishing} onClose={() => setPublishing(null)} />
          </Suspense>
        </LoadBoundary>
      )}
    </>
  );

  if (!docked) {
    return (
      <DrawerFrame style={style} className={className} after={dialogs}>
        {panel}
      </DrawerFrame>
    );
  }
  return (
    <>
      <aside id={sidebarId} aria-label={t("shell.treeDrawer.fileTree")} hidden={hidden} style={style} className={`w-(--sidebar-width) flex-none ${className}`}>
        {panel}
      </aside>
      {dialogs}
    </>
  );
}
