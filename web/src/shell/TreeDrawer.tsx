// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, CalendarClock, CalendarDays, Camera, ChevronRight, CircleHelp, CircleUserRound, Columns2, Download, Ellipsis, Eye, EyeOff, FilePlus, Flag, Folder, FolderInput, FolderMinus, FolderPlus, Globe, History, Images, Link2, LogOut, Pencil, Settings, Sparkles, SquareKanban, SquareTerminal, Table2, Trash2, Upload, Users, Waypoints } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import { useBoardAction } from "../api/board";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { atLeast, fileKindOfEntry, findFolder, mayChange, ownerLabel, useEmbeddingProviders, useLevel, useTree, useVaults, type Level, type TreeFolder, type VaultView } from "../api/notes";
import { boardUrl, calendarUrl, fetchLogUrl, folderOf, galleryUrl, inVault, markerOf, publishableAsNote, titleOf, vaultOf, viewUrl, type FileKind, type LightboxState } from "../api/paths";
import { usePublications, usePublishEnabled } from "../api/publications";
import { storageText } from "../api/storage";
import { LoadBoundary, LoadFailedSheet } from "../components/AppError";
import { isBaseFile, useQueryList } from "../queries/queryList";
import { fileKindIcon } from "../components/fileKindIcon";
import { FormError } from "../components/form";
import { Menu, type MenuItem } from "../components/Menu";
import { LeaveDialog } from "../components/shownOnce";
import { useOfflineCopy } from "../offline/copy";
import { lockEverywhere, NEEDS_CONNECTION, uploaded, useOffline, useOfflineMode } from "../offline/mode";
import SignOutDialog from "../offline/SignOutDialog";
import { PENDING_NOTICE, signOutOffline } from "../offline/unlock";
import { topDialog, useDialog } from "../hooks/useDialog";
import { sidebarStep, useSidebarWidth } from "../hooks/useSidebarWidth";
import { useTruncated } from "../hooks/useTruncated";
import { exportUrl } from "../data/exportUrl";
import ExportConfirm from "../data/ExportConfirm";
import { useMarkDiscreet } from "../discreet/api";
import DiscreetPill, { DiscreetFrame, useRevealed } from "../discreet/DiscreetPill";
import PinDialog from "../discreet/PinDialog";
import { goneVault, useDiscreet } from "../discreet/state";
import { useEditor } from "../state/editor";
import { useWide } from "../hooks/useWide";
import { useOpenNote } from "./openInPane";
import { useCurlEnabled } from "../routes/MayFetch";
import { labelOf } from "../shortcuts/registry";
import { isPhone } from "../update/InstallHint";
import { extOf, photoName } from "../upload/photoName";
import { useSession } from "../state/session";
import AccessList from "./AccessList";
import { useMarking } from "./ConfirmMark";
import { copyItems, noteNames, type NoteNames } from "./copyItems";
import MemberPanel, { LeaveVaultDialog } from "./MemberPanel";
import ConnectObsidianDialog from "./ConnectObsidianDialog";
import DeleteVaultDialog from "./DeleteVaultDialog";
import EmbeddingsDialog from "./EmbeddingsDialog";
import RenameVaultDialog from "./RenameVaultDialog";
import type { MoveSubject } from "./MoveDialog";
import { publishingItems } from "./publishingItems";
import { filterTree, usedFlags } from "./treeFilter";
import { orderTree, useTreeOrder } from "./treeOrder";
import TreeTools, { type TreeSearch } from "./TreeTools";
import { useCopied } from "./useCopied";
import { useNoteEntry } from "../calendar/api";
import { calendarItems, useRemoveFromCalendar, useTaskSwitch } from "../calendar/DateDialog";
import Badge from "../calendar/Badge";
import { useBadge } from "../calendar/useBadge";
import type { FlagName } from "../flags/api";
import { flagItem } from "../flags/flagItem";
import { flaggable } from "../flags/FlagMenu";
import FlagIcon from "../flags/FlagIcon";
import VaultSwitcher from "./VaultSwitcher";
import { forgetLastNote } from "./lastNote";
import { useKeepOffline } from "../offline/keepOffline";

const PublishDialog = lazy(() => import("./PublishDialog"));

/** The docked sidebar's id: the top bar's button controls it. */
export const sidebarId = "file-tree";

export type Row =
  | { kind: "folder"; folder: TreeFolder; depth: number; count: number; open: boolean }
  | { kind: "note"; path: string; depth: number; fileKind: FileKind; version?: string | null; flag?: string | null };

/** What a tree entry holds, as the server says (`kind`); an entry without one is a note. */

const count = (f: TreeFolder): number => f.notes.length + f.folders.reduce((n, sub) => n + count(sub), 0);

/** The visible rows in the order of `folder` (the server's, or `orderTree`'s): as `ls`, a level's folders first, then its notes and attachments. */
export function rows(folder: TreeFolder, expanded: Record<string, boolean>, depth = 0): Row[] {
  return [
    ...folder.folders.flatMap((f): Row[] => {
      const open = !!expanded[f.path];
      return [{ kind: "folder", folder: f, depth, count: count(f), open }, ...(open ? rows(f, expanded, depth + 1) : [])];
    }),
    ...folder.notes.map((n): Row => ({ kind: "note", path: n.path, depth, fileKind: fileKindOfEntry(n), version: n.version, flag: n.flag })),
  ];
}

const rowParts = "flex min-w-0 flex-1 items-center gap-2 rounded-[8px] pr-2.5 text-left text-[15px] focus-visible:outline-2 focus-visible:outline-accent";
const rowClass = `${rowParts} min-h-11`;
// The name of a folder that opens a view sits beside its own chevron button, 48 px like it. The button starts as an
// ordinary folder row does (6 px, the chevron, 8 px, the folder icon: 46 px) and the name 6 px after its 48, so both
// line up with the other folders'; selected, the two read as one row.
const viewToggleClass = "flex size-12 flex-none items-center gap-2 rounded-l-[8px] pl-1.5 focus-visible:outline-2 focus-visible:outline-accent";
const viewRowClass = `${rowParts.replace("rounded-[8px]", "rounded-r-[8px]")} min-h-12 pl-1.5`;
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
const UnpublishableMark = () => <EyeOff size={14} role="img" aria-label="Unpublishable" className="flex-none text-dim" />;

type FolderActions = {
  onNewNote(folder: string): void;
  onNewFolder(parent: string): void;
  onMove(subject: MoveSubject): void;
  onRemove(folder: string): void;
  /** Take photo: the camera, its photo into `folder`. */
  onPhoto(folder: string): void;
  removing: boolean;
  /** The caller's level in the vault: below `write` a folder has no actions, and the board's folder wants `maintain`. */
  level: Level;
  publishing: Publishing | null;
  /** Keep offline for a folder (its path in the vault, "" the vault): only with a copy on this device. */
  keepOffline(folder: string): MenuItem[];
};

/**
 * The items of a folder's menu (the vault's root too, which can't be moved; the toolbar's menu adds the vault's own
 * entries to them). An empty folder shown in the tree is there only by its marker, so it can be removed: without
 * asking, as the trash keeps it.
 */
function folderItems(folder: TreeFolder, { onNewNote, onNewFolder, onMove, onRemove, onPhoto, removing, level, publishing, keepOffline }: FolderActions): MenuItem[] {
  const inner = folder.path.split("/").length > 2;
  const writes = atLeast(level, "write");
  const moves = inner && mayChange(level, folder.path);
  // Offline, the copy makes notes only (offline mode design §3): folders, files and moves need a connection.
  return [
    ...(writes
      ? [
          { label: "New note here", icon: FilePlus, onSelect: () => onNewNote(folder.path) },
          { label: "New folder…", icon: FolderPlus, onSelect: () => onNewFolder(folder.path), needsConnection: true },
          { id: "upload", label: "Upload here", icon: Upload, onSelect: () => useEditor.getState().openUpload(folder.path), needsConnection: true },
          // Only where the browser opens a camera: on a desktop it would open the file chooser, as Upload here does.
          ...(isPhone() ? [{ label: "Take photo", icon: Camera, onSelect: () => onPhoto(folder.path), needsConnection: true }] : []),
        ]
      : []),
    ...(moves ? [{ label: "Rename or move…", icon: FolderInput, onSelect: () => onMove({ kind: "folder", path: folder.path }), needsConnection: true }] : []),
    ...(moves && folder.folders.length === 0 && folder.notes.length === 0
      ? [{ label: "Remove folder", icon: FolderMinus, onSelect: () => onRemove(folder.path), disabled: removing, needsConnection: true }]
      : []),
    // The vault itself is no folder to mark.
    ...(inner ? entriesOf(publishing, folder.path, false) : []),
    ...keepOffline(inVault(folder.path)),
  ];
}

function FolderMenu({ folder, ...actions }: FolderActions & { folder: TreeFolder }) {
  const items = folderItems(folder, actions);
  if (items.length === 0) return null;
  return (
    <Menu label={`Actions for ${folder.name}`} items={items} placement="below" className={menuButtonClass}>
      <Ellipsis size={18} aria-hidden />
    </Menu>
  );
}

/**
 * A folder's entry; the selected one (just made, or found by its name) is marked, and the first time it is shown
 * after that, scrolled to and focused: once only, not again each time it is shown anew (its parent opened again).
 *
 * With `view` (the vault's Calendar and Board folders, spec §2.3.2), a tap on the name opens that view and the chevron
 * is a button of its own that opens and closes the folder.
 */
function FolderButton({
  folder,
  count,
  open,
  selected,
  unpublishable,
  view,
  onToggle,
}: {
  folder: TreeFolder;
  count: number;
  open: boolean;
  selected: boolean;
  unpublishable: boolean;
  view?: { label: string; open(): void };
  onToggle(): void;
}) {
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
  const described = useId();
  const chevron = <ChevronRight size={14} aria-hidden className={`flex-none text-dim transition-transform ${open ? "rotate-90" : ""}`} />;
  if (view) {
    return (
      <>
        <button
          type="button"
          aria-label={`${open ? "Hide" : "Show"} the folder ${folder.name}`}
          aria-expanded={open}
          onClick={onToggle}
          className={`${viewToggleClass} ${selected ? "bg-accent/15 text-accent-text" : "text-text-body"}`}
        >
          {chevron}
          <Folder size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
        </button>
        <button
          ref={button}
          type="button"
          data-tree-row
          aria-label={view.label}
          // The name says what the tap does; the mark and the count, which it hides, are its description, each as plain
          // text of its own.
          aria-describedby={unpublishable ? `${described}-mark ${described}-count` : `${described}-count`}
          aria-current={selected ? "true" : undefined}
          onClick={view.open}
          {...truncated}
          className={`${viewRowClass} font-medium ${selected ? "bg-accent/15 text-accent-text" : "text-text-body"}`}
        >
          <span ref={ref} className="min-w-0 flex-1 truncate">{folder.name}</span>
          {unpublishable && (
            <span id={`${described}-mark`} className="flex-none text-dim">
              <EyeOff size={14} aria-hidden />
              <span className="sr-only">Unpublishable</span>
            </span>
          )}
          <span id={`${described}-count`} className="flex-none font-mono text-[11px] text-dim">
            <span aria-hidden>{count}</span>
            <span className="sr-only">{count === 1 ? "1 item" : `${count} items`}</span>
          </span>
        </button>
      </>
    );
  }
  return (
    <button
      ref={button}
      type="button"
      data-tree-row
      aria-expanded={open}
      aria-current={selected ? "true" : undefined}
      onClick={onToggle}
      {...truncated}
      className={`${rowClass} pl-1.5 font-medium ${selected ? "bg-accent/15 text-accent-text" : "text-text-body"}`}
    >
      {chevron}
      <Folder size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
      <span ref={ref} className="min-w-0 flex-1 truncate">{folder.name}</span>
      {unpublishable && <UnpublishableMark />}
      <span className="flex-none font-mono text-[11px] text-dim">
        {count}
        <span className="sr-only">{count === 1 ? " item" : " items"}</span>
      </span>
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
export const trashItem = (asks: boolean, onSelect: () => void): MenuItem => ({ label: asks ? "Move to trash…" : "Move to trash", icon: Trash2, onSelect, hint: "Del", danger: true, group: "danger" });

/** What a file row's "Delete" opens: a note's dialog, or an attachment's at the version the tree shows. */
export type DeleteSubject = { kind: "note"; path: string } | { kind: "attachment"; path: string; version: string };

/** A sheet of the vault's that opens over the tree: from its menu, or the archive from its entry below the tree. */
export type VaultSheet = { kind: "trash" | "activity" | "checkpoints" | "archive"; vault: string };

/**
 * The menu of a note or attachment, which copying gives entries at any level. An attachment moves as one (its extension
 * kept); one without a version, which the server's deletion needs, can't be deleted from here.
 */
function FileMenu({
  row,
  names,
  level,
  publishing,
  copy,
  onMove,
  onDelete,
  onDate,
  onRemoveDate,
  onTask,
  onFlag,
  onOpenBeside,
  onGraph,
}: {
  row: Extract<Row, { kind: "note" }>;
  names: NoteNames | undefined;
  level: Level;
  publishing: Publishing | null;
  copy(text: string): void;
  onMove(subject: MoveSubject): void;
  onDelete(subject: DeleteSubject): void;
  onDate?: (path: string) => void;
  onRemoveDate(path: string): void;
  onTask(path: string, task: boolean): void;
  onFlag?: OnFlag;
  /** From 1280 px on: opens the note in the split view's right pane. */
  onOpenBeside?: (path: string) => void;
  onGraph?: (path: string) => void;
}) {
  const note = row.fileKind === "note";
  const { path, version } = row;
  const changes = mayChange(level, path);
  // Not while the note is being named from its heading: a name given by hand must not lose that race.
  const renaming = useEditor((s) => s.renaming.includes(path));
  // Whether the note has a date is asked for once its menu opens, not for every note in the tree.
  const [asked, setAsked] = useState(false);
  const dated = useNoteEntry(note ? path : null, asked && changes && !!onDate);
  // The blocks of UX package spec §1: open, copy, organise, publish, and Move to trash last, alone and in red.
  const items: MenuItem[] = [
    ...(note && onOpenBeside ? [{ label: "Open beside", icon: Columns2, onSelect: () => onOpenBeside(path), group: "open" }] : []),
    ...(note && onGraph ? [{ label: "Open graph…", icon: Waypoints, onSelect: () => onGraph(path), group: "open" }] : []),
    ...copyItems(path, names, note, copy),
    ...(changes && !renaming ? [{ label: "Rename or move…", icon: FolderInput, onSelect: () => onMove({ kind: note ? "note" : "attachment", path }), needsConnection: true, hint: "F2", group: "organise" }] : []),
    ...(changes && note && onFlag && flaggable(path) ? [flagItem(row.flag, (flag) => onFlag(path, flag), () => onFlag(path))] : []),
    ...(changes && note && onDate ? calendarItems(path, dated, onDate, onRemoveDate, onTask).map((item) => ({ ...item, group: "organise" })) : []),
    // An attachment can be marked too: a copy that holds it is then withdrawn (publish spec §3.6).
    ...entriesOf(publishing, path, note),
    ...(!changes
      ? []
      : note
        ? [trashItem(!!publishing?.published?.includes(path), () => onDelete({ kind: "note", path }))]
        : [{ ...trashItem(false, () => version && onDelete({ kind: "attachment", path, version })), disabled: !version, needsConnection: true }]),
  ];
  return (
    <Menu label={`Actions for ${titleOf(path)}`} items={items} placement="below" className={menuButtonClass} onOpen={() => setAsked(true)}>
      <Ellipsis size={18} aria-hidden />
    </Menu>
  );
}

/** The quieter mark's words, for the note open in the split view's other pane. */
const otherPaneId = "tree-other-pane";

/**
 * A note's row: the current note (the focused pane's) marked with a fill; the note in the split view's other pane
 * (`other`) with an outline only, described as such.
 */
function NoteButton({ path, fileKind, flag, current, other = false, query = false, unpublishable, onOpen }: { path: string; fileKind: FileKind; flag?: string | null; current: boolean; other?: boolean; query?: boolean; unpublishable: boolean; onOpen(): void }) {
  const { ref, ...truncated } = useTruncated<HTMLSpanElement>(path);
  // A query note or `.base` file has a small table for its icon (5.7, Q3).
  const Icon = query ? Table2 : fileKindIcon[fileKind];
  const quiet = other && !current;
  return (
    <button
      type="button"
      data-tree-row
      aria-current={current ? "page" : undefined}
      aria-describedby={quiet ? otherPaneId : undefined}
      onClick={onOpen}
      data-file-kind={fileKind}
      data-query={query || undefined}
      aria-label={query ? `${titleOf(path)} (query)` : undefined}
      {...truncated}
      className={`${rowClass} pl-[22px] ${current ? "bg-accent/15 text-accent-text" : quiet ? "text-text-body outline-1 -outline-offset-1 outline-accent/60" : "text-text-body"}`}
    >
      <Icon size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
      <span ref={ref} className="min-w-0 flex-1 truncate">{titleOf(path)}</span>
      <FlagIcon flag={flag} size={14} />
      {unpublishable && <UnpublishableMark />}
    </button>
  );
}

/** The archive's entry at the bottom of the tree, dimmed: what it holds is put away, yet it takes space. */
function ArchiveEntry({ files, bytes, onOpen }: { files: number; bytes: number; onOpen(): void }) {
  return (
    <button type="button" data-tree-row onClick={onOpen} className={`${rowClass} mt-1 w-full pl-[22px] text-muted`}>
      <Archive size={18} strokeWidth={1.8} aria-hidden className="flex-none text-dim" />
      <span className="min-w-0 flex-1 truncate">
        Archive · {files === 1 ? "1 item" : `${files} items`} · {storageText(bytes)}
      </span>
    </button>
  );
}

/**
 * The drag handle on the sidebar's right edge (from `md` widths on: the drawer's `md:`, and the docked sidebar). A
 * separator that is focusable is a window splitter (ARIA): arrows resize, Home and End jump to the limits, a double
 * click resets.
 */
function ResizeHandle({ sidebar, onDragging }: { sidebar: ReturnType<typeof useSidebarWidth>; onDragging(dragging: boolean): void }) {
  const { width, min, max, set, store, reset } = sidebar;
  const [drag, setDrag] = useState<{ x: number; width: number } | null>(null);

  const end = () => {
    if (!drag) return;
    setDrag(null);
    onDragging(false);
    store();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const next = { ArrowLeft: width - sidebarStep, ArrowRight: width + sidebarStep, Home: min, End: max }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    set(next);
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection from the press
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ x: e.clientX, width });
    onDragging(true);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the sidebar"
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => drag && set(drag.width + e.clientX - drag.x, false)}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={reset}
      className={`absolute inset-y-0 -right-1 z-10 hidden w-2 cursor-col-resize touch-none select-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none md:block ${drag ? "bg-accent/40" : ""}`}
    />
  );
}

function AccountRow() {
  const navigate = useNavigate();
  // The drawer's state outlives the page: left open, it would be open again on the way back to the notes.
  const close = () => useEditor.getState().setOverlay("none");
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const badge = useBadge();
  const offline = useOffline();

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
  // link can't be disabled, so it goes nowhere then. Settings stays, opening on its Offline page, which works offline.
  const reach = offline ? { "aria-disabled": true, title: NEEDS_CONNECTION, onClick: (e: MouseEvent) => e.preventDefault() } : { onClick: close };
  // Domain decides where a function lives, frequency only how it is reached (ADR 0048): What's on is a shortcut
  // to its tab in Me, not a home of its own; what is used least sits in the row at the bottom, without a heading.
  return (
    <nav aria-label="Account" className="flex flex-col">
      <Link to="/me/whats-on" {...reach} className={link}>
        <CalendarClock size={16} aria-hidden className="text-muted" />
        <span className="flex-1">What's on</span>
        <Badge count={badge.count} overdue={badge.overdue} />
      </Link>
      <Link to="/me/whats-on" {...reach} className={link}>
        <CircleUserRound size={16} aria-hidden className="text-muted" />
        Me …
      </Link>
      <Link to={offline ? "/settings/offline" : "/settings/appearance"} onClick={close} className={link}>
        <Settings size={16} aria-hidden className="text-muted" />
        Settings …
      </Link>
      <div role="group" aria-label="Help, console and sign-out" className="mt-1 flex items-center border-t border-line pt-1">
        {/* The keyboard's shortcuts for now; a manual later. It needs no connection. */}
        <Link to="/shortcuts" onClick={close} aria-label="Keyboard shortcuts" title={`Keyboard shortcuts (${labelOf("shortcuts")})`} className={`${link} justify-center`}>
          <CircleHelp size={16} aria-hidden className="text-muted" />
        </Link>
        <Link to="/console" {...reach} {...(offline ? {} : { title: `Console (${labelOf("console")})` })} className={link}>
          <SquareTerminal size={16} aria-hidden className="text-muted" />
          Console
        </Link>
        <button type="button" onClick={() => void signOut()} className={`${link} ml-auto`}>
          <LogOut size={16} aria-hidden className="text-muted" />
          Sign out
        </button>
      </div>
      {failed && (
        <p role="alert" className="w-full px-2 pb-1 text-sm text-text">
          Couldn't sign out. Try again.
        </p>
      )}
      {waitingAsk !== null && <SignOutDialog waiting={waitingAsk} onStay={() => setWaitingAsk(null)} onSignOut={(remove) => void signOut(true, remove ? "remove" : "keep")} />}
      {asking && (
        <LeaveDialog
          id="sign-out-unsaved"
          title="Sign out with unsaved changes?"
          text="The open note has changes that aren't saved. Signing out now loses them."
          leaveLabel="Sign out anyway"
          onStay={() => setAsking(false)}
          onLeave={() => void signOut(true)}
        />
      )}
    </nav>
  );
}

/** What the drawer adds around the tree below the desktop breakpoint: a modal dialog with a focus trap, and the scrim. */
function DrawerFrame({ style, className, children, after }: { style: CSSProperties; className: string; children: ReactNode; after: ReactNode }) {
  const close = () => useEditor.getState().setOverlay("none");
  const dialog = useDialog<HTMLDivElement>(close);
  return (
    <div className="absolute inset-0 z-20 flex">
      <div ref={dialog} role="dialog" aria-modal="true" aria-label="File tree" data-drawer style={style} className={`k-drawer w-[318px] max-w-[85%] md:w-(--sidebar-width) md:max-w-none ${className}`}>
        {children}
      </div>
      <button type="button" aria-label="Close file tree" onClick={close} className="flex-1 bg-black/55" />
      {after}
    </div>
  );
}

/**
 * The tree from the left: the active vault's tree, then the vault switcher and the account row at the bottom. The
 * vault's menu also opens its trash, its activity and its checkpoints (`onVaultSheet`), as sheets over it, and a dimmed
 * entry below the tree its archive, which the tree leaves out. Below the
 * desktop breakpoint a drawer over the note, which a note opened from it closes; from there on (`docked`) a sidebar
 * beside the note that stays open and is no dialog, so the focus moves freely between it and the note.
 */
export default function TreeDrawer(props: {
  docked?: boolean;
  /** Docked only: collapsed, yet kept in the page, so the top bar's button has something to control. */
  hidden?: boolean;
  onNewNote(folder: string): void;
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
  const { docked = false, hidden = false, onNewNote, onNewFolder, onNewVault, onMove, onDelete, onVaultSheet, onDate, onFlag, onGraph } = props;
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
  const providers = useEmbeddingProviders();
  const [choosingEmbeddings, setChoosingEmbeddings] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [member, setMember] = useState(false);
  const [askingPin, setAskingPin] = useState(false);
  const [deletingVault, setDeletingVault] = useState<string | null>(null);
  const [renamingVault, setRenamingVault] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ vault: string; membership: string } | null>(null);
  const sidebar = useSidebarWidth();
  const [resizing, setResizing] = useState(false);
  const active = vaults.data?.find((v) => v.name === activeVault);
  const keepOffline = useKeepOffline(active?.id);
  const membership = active?.membership;
  const embeddings = active?.embeddings;
  const curl = useCurlEnabled();
  // Offline after a reload, before the list is in, what the copy knows of the vault (`useLevel`), as the note's menu.
  const level = useLevel(activeVault);
  const createBoard = useBoardAction(activeVault ?? "");
  const queryClient = useQueryClient();
  // A 404: removed meanwhile, which is what was asked.
  const removeFolder = useMutation({
    mutationFn: async (folder: string) => {
      const vault = vaultOf(folder);
      const result = await api.DELETE("/api/files/{vault}/{path}", { params: { path: { vault, path: markerOf(folder) } } });
      if (result.response.status !== 404) await call(Promise.resolve(result));
    },
    onSuccess: (_, folder) => queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(folder)] }),
  });
  // Her own vault's alone: a member is told nothing of marks, nor offered publishing (publish spec §3.10).
  const ownVault = !!active && active.owner == null && level === "owner";
  const publishEnabled = usePublishEnabled();
  const publications = usePublications(activeVault ?? "", ownVault && !!activeVault);
  const published = publications.data?.publications.map((p) => p.path);
  const marking = useMarking(published);
  // Said here, not over the note: the drawer covers that on a phone.
  const copied = useCopied("mx-[18px] mb-2.5");
  const removeDate = useRemoveFromCalendar(copied.say);
  const switchTask = useTaskSwitch(copied.say);
  // Counted once per tree, not once per row: what makes a bare name unique for Copy link.
  const names = useMemo(() => tree.data && noteNames(tree.data.root), [tree.data]);
  // The tree's search and order (spec §3): the rows of what the search finds, in the order chosen. While it finds,
  // every folder on the way is open; one closed by hand stays closed until the words or the flag change.
  const [search, setSearch] = useState<TreeSearch | null>(null);
  const [order, setOrder] = useTreeOrder(activeVault);
  // Find by name looks in one vault: another one, or this one hidden, starts it closed.
  useEffect(() => setSearch(null), [activeVault]);
  const finding = !!search && (search.words.trim() !== "" || search.flag !== null);
  const found = useMemo(() => (tree.data && finding ? filterTree(tree.data.root, search.words, search.flag) : null), [tree.data, finding, search?.words, search?.flag]);
  const shownRoot = useMemo(() => tree.data && orderTree(found?.root ?? tree.data.root, order), [tree.data, found, order]);
  const [shut, setShut] = useState<Record<string, boolean>>({});
  useEffect(() => setShut({}), [found]);
  const expanded = found ? Object.fromEntries([...found.open].filter((f) => !shut[f]).map((f) => [f, true])) : expandedFolders;
  const toggle = (folder: string) => (found ? setShut((s) => ({ ...s, [folder]: !s[folder] })) : toggleFolder(folder));
  const nothing = !!found && found.root.folders.length + found.root.notes.length === 0;
  const flagsInUse = useMemo(() => (tree.data ? usedFlags(tree.data.root) : []), [tree.data]);
  // New note and New folder go into the folder marked, else the open note's folder, else the vault's root.
  const placeFor = (root: string) =>
    selectedFolder && vaultOf(selectedFolder) === activeVault ? selectedFolder : currentPath && vaultOf(currentPath) === activeVault ? folderOf(currentPath) : root;
  // Reveal: the folders above the open note open, and its row comes into view with the focus, once it is drawn.
  const [revealTick, setRevealTick] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const reveal = (path: string) => {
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
        setRenamingVault((vault) => (goneVault(s, vault) ? null : vault));
        setDeletingVault((vault) => (goneVault(s, vault) ? null : vault));
        setLeaving((left) => (goneVault(s, left?.vault) ? null : left));
        setPublishing((path) => (path && goneVault(s, vaultOf(path)) ? null : path));
        // The dialogs of the active vault: as the hide begins it is still the one being hidden (the drawer then moves to
        // an ordinary vault, and an open dialog would carry on with that one instead).
        const active = useEditor.getState().activeVault;
        if (active && s.gone.has(active) && !previous.gone.has(active)) {
          setSharing(false);
          setMember(false);
          setConnecting(false);
          setExporting(false);
          setChoosingEmbeddings(false);
        }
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
  const folderActions: FolderActions = {
    onNewNote,
    onNewFolder,
    onMove,
    onRemove: (folder) => removeFolder.mutate(folder),
    onPhoto: (folder) => {
      photoFolder.current = folder;
      camera.current?.click();
    },
    removing: removeFolder.isPending,
    level,
    publishing: publishingActions,
    keepOffline,
  };
  const hasBoard = !!(activeVault && tree.data && findFolder(tree.data.root, `/${activeVault}/Board`)?.notes.some((n) => n.name === "Board.md"));
  // The board is a page of its own: the drawer, left open, would be open again on the way back to the notes.
  const openBoard = (vault: string) => {
    setOverlay("none");
    navigate(boardUrl(vault));
  };
  const openCalendar = (vault: string) => {
    setOverlay("none");
    navigate(calendarUrl(vault));
  };
  // The vault's own Calendar and Board folders open their views; any other folder of that name is a folder.
  const folderView = (row: Extract<Row, { kind: "folder" }>, vault: string) => {
    if (row.depth !== 0) return undefined;
    if (row.folder.path === `/${vault}/Calendar`) return { label: "Calendar, open the calendar", open: () => openCalendar(vault) };
    if (row.folder.path === `/${vault}/Board` && hasBoard) return { label: "Board, open the board", open: () => openBoard(vault) };
    return undefined;
  };
  // Across the vaults, a page of its own as the calendar.
  const openRecent = () => {
    setOverlay("none");
    navigate("/recent");
  };
  const openGallery = (vault: string) => {
    setOverlay("none");
    navigate(galleryUrl(vault));
  };
  const openFetchLog = (vault: string) => {
    setOverlay("none");
    navigate(fetchLogUrl(vault));
  };
  /** A note opens as the note; an attachment in the lightbox, which pages through its folder's attachments. */
  const openEntry = (path: string, fileKind: FileKind) => {
    if (!docked) setOverlay("none");
    if (fileKind === "note") return openNote(path);
    const folder = tree.data && findFolder(tree.data.root, folderOf(path));
    const paths = folder?.notes.filter((n) => fileKindOfEntry(n) !== "note").map((n) => n.path) ?? [path];
    navigate(viewUrl(path), { state: { paths } satisfies LightboxState });
  };
  // Offered only where the admin set up an external provider: otherwise there is nothing to choose. Like pairing a
  // device with a vault shared with her, which comes later, it is the owner's alone; making a board wants `maintain`.
  const owner = level === "owner";
  // While the discreet vaults are shown, an amber frame around the sidebar (spec §3.7), and the mark in the vault's menu.
  const revealed = useRevealed();
  const markDiscreet = useMarkDiscreet();
  // The active vault's share of What's on, on its Calendar.
  const share = useBadge().vaults.get(activeVault ?? "");
  // Offline, all of the vault's own entries but the gallery need a connection (offline mode design §3).
  const vaultItems: MenuItem[] = [
    ...(activeVault
      ? [
          { label: "Trash", icon: Trash2, onSelect: () => onVaultSheet({ kind: "trash", vault: activeVault }), needsConnection: true },
          { label: "Activity", icon: History, onSelect: () => onVaultSheet({ kind: "activity", vault: activeVault }), needsConnection: true },
          { label: "Checkpoints", icon: Flag, onSelect: () => onVaultSheet({ kind: "checkpoints", vault: activeVault }), needsConnection: true },
          // Every vault has a calendar, a view of its notes with a time: nothing to make first, nothing to look for.
          { label: "Calendar", icon: CalendarDays, onSelect: () => openCalendar(activeVault), after: share && <Badge count={share.count} overdue={share.overdue} />, needsConnection: true },
          // Made from the template at once, so no ellipsis: that would promise a dialog.
          ...(hasBoard
            ? [{ label: "Board", icon: SquareKanban, onSelect: () => openBoard(activeVault), needsConnection: true }]
            : atLeast(level, "maintain")
              ? [{ label: "Create board", icon: SquareKanban, onSelect: () => createBoard.mutate({ kind: "create" }, { onSuccess: () => openBoard(activeVault) }), needsConnection: true }]
              : []),
          { label: "Gallery", icon: Images, onSelect: () => openGallery(activeVault) },
          { id: "recent", label: "Recent changes", icon: History, onSelect: openRecent, needsConnection: true },
          ...(owner
            ? [
                { label: "Share…", icon: Users, onSelect: () => setSharing(true), needsConnection: true },
                // Held as chosen: the rename changes the active vault before the dialog closes.
                { label: "Rename vault…", icon: Pencil, onSelect: () => setRenamingVault(activeVault), needsConnection: true },
              ]
            : []),
          { label: "Connect Obsidian…", icon: Link2, onSelect: () => setConnecting(true), needsConnection: true },
          // Her side of a vault shared with her: owner, role, provider, her name for it, and leaving.
          ...(active?.membership ? [{ label: "Shared with you…", icon: Users, onSelect: () => setMember(true), needsConnection: true }] : []),
          { label: "Export as ZIP…", icon: Download, onSelect: () => setExporting(true), needsConnection: true },
          // Every member may open it: the server shows the owner and maintainers every entry, a member her own.
          ...(curl ? [{ label: "Fetch log…", icon: Globe, onSelect: () => openFetchLog(activeVault), needsConnection: true }] : []),
        ]
      : []),
    ...(owner && embeddings && providers.data?.some((p) => p.external) ? [{ label: "Search by meaning…", icon: Sparkles, onSelect: () => setChoosingEmbeddings(true), needsConnection: true }] : []),
    // Only in the mode, as the switch in Settings: outside it the menu tells nothing. The icon says what selecting does.
    ...(revealed && active && active.kind !== "skills"
      ? [
          {
            label: active.discreet ? "Not discreet" : "Discreet",
            icon: active.discreet ? Eye : EyeOff,
            disabled: markDiscreet.isPending,
            needsConnection: true,
            onSelect: () => {
              const next = !active.discreet;
              markDiscreet.mutate({ vault: active.name, discreet: next }, { onSuccess: () => copied.say(next ? "Marked as discreet" : "No longer discreet") });
            },
          },
        ]
      : []),
    // Last, away from the everyday entries; the dialog Settings has, with the name typed and the password.
    ...(owner && activeVault ? [{ label: "Delete vault…", icon: Trash2, onSelect: () => setDeletingVault(activeVault), needsConnection: true }] : []),
    // A member's way out, last for the same reason. Held as chosen: leaving forgets the active vault before the dialog closes.
    ...(membership && activeVault ? [{ label: "Leave this vault…", icon: LogOut, onSelect: () => setLeaving({ vault: activeVault, membership }), needsConnection: true }] : []),
  ];

  // F2 and Del on a file's row, as in file managers (UX package spec §10.1): Rename or move… and Move to trash, where
  // its menu offers them. Not on the row's ⋯, whose keys are the menu's.
  const fileKeys = (e: React.KeyboardEvent<HTMLLIElement>, row: Extract<Row, { kind: "note" }>) => {
    if ((e.key !== "F2" && e.key !== "Delete") || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !(e.target as HTMLElement).hasAttribute("data-tree-row")) return;
    const note = row.fileKind === "note";
    if (!mayChange(level, row.path) || (offline && (e.key === "F2" || !note))) return;
    e.preventDefault();
    if (e.key === "F2") {
      if (!useEditor.getState().renaming.includes(row.path)) onMove({ kind: note ? "note" : "attachment", path: row.path });
    } else if (note) onDelete({ kind: "note", path: row.path });
    else if (row.version) onDelete({ kind: "attachment", path: row.path, version: row.version });
  };

  const style = { "--sidebar-width": `${sidebar.width}px` } as CSSProperties;
  const className = `relative flex h-full flex-col border-r border-line bg-surface ${resizing ? "select-none" : ""}`;
  // `data-autofocus` is for the drawer, a dialog that takes the focus in; the docked sidebar is a landmark beside the note.
  const panel = (
    <>
      <div className="flex flex-none items-start gap-2 px-[18px] pt-[18px] pb-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[11px] tracking-[0.08em] text-dim uppercase">{active?.owner != null ? `Shared by ${ownerLabel(active)}` : "Vault"}</p>
          <h2 tabIndex={-1} data-autofocus={docked ? undefined : true} className="mt-0.5 truncate text-[22px] font-bold text-text focus:outline-none">{activeVault ?? "No vault yet"}</h2>
        </div>
      </div>
      {createBoard.isError && (
        <div className="flex-none px-[18px] pb-2.5">
          <FormError>{errorText(createBoard.error)}</FormError>
        </div>
      )}
      {removeFolder.isError && (
        <div className="flex-none px-[18px] pb-2.5">
          <FormError>{errorText(removeFolder.error)}</FormError>
        </div>
      )}
      {marking.error && (
        <div className="flex-none px-[18px] pb-2.5">
          <FormError>{errorText(marking.error)}</FormError>
        </div>
      )}
      {markDiscreet.isError && (
        <div className="flex-none px-[18px] pb-2.5">
          <FormError>{errorText(markDiscreet.error)}</FormError>
        </div>
      )}
      {copied.status}
      {tree.data && activeVault && !notKept && (
        <TreeTools
          vault={activeVault}
          writes={atLeast(level, "write")}
          onNewNote={() => onNewNote(placeFor(tree.data.root.path))}
          onNewFolder={() => onNewFolder(placeFor(tree.data.root.path))}
          onReveal={currentPath && vaultOf(currentPath) === activeVault ? () => reveal(currentPath) : null}
          onCollapse={() => useEditor.getState().collapseFolders()}
          onUpload={() => useEditor.getState().openUpload(tree.data.root.path)}
          onRecent={openRecent}
          calendar={{ open: () => openCalendar(activeVault), share }}
          board={hasBoard ? () => openBoard(activeVault) : null}
          menu={[...folderItems(tree.data.root, folderActions), ...vaultItems]}
          flags={flagsInUse}
          search={search}
          onSearch={setSearch}
          order={order}
          onOrder={setOrder}
          nothing={nothing}
        />
      )}

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-1 [scrollbar-width:none]">
        {tree.isError && <p className="px-2.5 text-sm text-muted">{errorText(tree.error)}</p>}
        {otherPath && (
          <span id={otherPaneId} hidden>
            Open in the other pane
          </span>
        )}
        {shownRoot && !notKept && (
          <ul>
            {rows(shownRoot, expanded).map((row) => (
              <li
                key={row.kind === "folder" ? row.folder.path : row.path}
                className="flex items-center"
                style={{ paddingLeft: row.depth * 18 }}
                onKeyDown={row.kind === "note" ? (e) => fileKeys(e, row) : undefined}
              >
                {row.kind === "folder" ? (
                  <>
                    <FolderButton
                      folder={row.folder}
                      count={row.count}
                      open={row.open}
                      selected={row.folder.path === selectedFolder}
                      unpublishable={!!marks?.includes(row.folder.path)}
                      view={activeVault ? folderView(row, activeVault) : undefined}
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
                      current={row.path === currentPath}
                      other={row.path === otherPath}
                      query={isBaseFile(row.path) || queryPaths.has(row.path)}
                      unpublishable={!!marks?.includes(row.path)}
                      onOpen={() => openEntry(row.path, row.fileKind)}
                    />
                    <FileMenu row={row} names={names} level={level} publishing={publishingActions} copy={copied.copy} onMove={onMove} onDelete={onDelete} onDate={onDate} onRemoveDate={removeDate} onTask={switchTask} onFlag={onFlag} onGraph={onGraph} onOpenBeside={wide ? (path) => openNote(path, { side: "right" }) : undefined} />
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {tree.data && !notKept && !found && tree.data.root.folders.length + tree.data.root.notes.length === 0 && (
          <p className="px-2.5 py-2 text-sm text-muted">{atLeast(level, "write") ? "No notes yet. Make the first with + New note above." : "No notes yet."}</p>
        )}
        {!!tree.data?.damaged && !notKept && (
          <p className="px-2.5 py-2 text-sm text-muted">
            {tree.data.damaged === 1 ? "1 note doesn't open, so it isn't shown." : `${tree.data.damaged} notes don't open, so they aren't shown.`}
          </p>
        )}
        {tree.data?.archive && activeVault && !notKept && !found && (
          <ArchiveEntry files={Number(tree.data.archive.files)} bytes={Number(tree.data.archive.bytes)} onOpen={() => onVaultSheet({ kind: "archive", vault: activeVault })} />
        )}
      </div>

      <div className="flex flex-none flex-col gap-2.5 border-t border-line px-3 pt-3 pb-[max(20px,env(safe-area-inset-bottom))]">
        {revealed && <DiscreetPill />}
        <VaultSwitcher onNewVault={onNewVault} onRename={() => setMember(true)} onMoreVaults={() => setAskingPin(true)} />
        <AccountRow />
      </div>
      {revealed && <DiscreetFrame />}
      {/* Last in the tab order: the tree and its controls come first. */}
      <ResizeHandle sidebar={sidebar} onDragging={setResizing} />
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
      {sharing && activeVault && <AccessList vault={activeVault} onClose={() => setSharing(false)} />}
      {member && activeVault && <MemberPanel vault={activeVault} onClose={() => setMember(false)} />}
      {askingPin && (
        <PinDialog
          onClose={() => setAskingPin(false)}
          onSettings={() => {
            setAskingPin(false);
            setOverlay("none");
          }}
        />
      )}
      {renamingVault && <RenameVaultDialog vault={renamingVault} onClose={() => setRenamingVault(null)} />}
      {deletingVault && <DeleteVaultDialog vault={deletingVault} onClose={() => setDeletingVault(null)} />}
      {leaving && <LeaveVaultDialog vault={leaving.vault} membership={leaving.membership} onClose={() => setLeaving(null)} />}
      {connecting && activeVault && <ConnectObsidianDialog vault={activeVault} onClose={() => setConnecting(false)} />}
      {marking.question}
      {publishing && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setPublishing(null)} />}>
          <Suspense>
            <PublishDialog path={publishing} onClose={() => setPublishing(null)} />
          </Suspense>
        </LoadBoundary>
      )}
      {exporting && activeVault && (
        <ExportConfirm title={`Export ${activeVault}?`} href={exportUrl([activeVault])} onClose={() => setExporting(false)} />
      )}
      {choosingEmbeddings && activeVault && embeddings && providers.data && (
        <EmbeddingsDialog
          vault={activeVault}
          current={embeddings}
          providers={providers.data}
          members={Number(active?.members ?? 0)}
          onClose={() => setChoosingEmbeddings(false)}
        />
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
      <aside id={sidebarId} aria-label="File tree" hidden={hidden} style={style} className={`w-(--sidebar-width) flex-none ${className}`}>
        {panel}
      </aside>
      {dialogs}
    </>
  );
}
