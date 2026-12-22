// SPDX-License-Identifier: AGPL-3.0-or-later
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useLocation, useMatch, useNavigate } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import { errorText } from "../api/error-text";
import { onRefusal } from "../api/client";
import { atLeast, isDrive, refusalOf, useCreateUntitled, type NewNote, useLevel, useNote, useNoteLoaded, useNoteMissing, useShownVaults, useTree, useVaults } from "../api/notes";
import { besideOf, folderOf, inSkills, noteUrl, paneUrl, pathFromRoute, vaultOf } from "../api/paths";
import { LoadBoundary, LoadFailedSheet } from "../components/AppError";
import { primaryButtonClass, secondaryButtonClass } from "../components/form";
import { showToast } from "../components/Toast";
import { entry } from "../commands/registry";
import { topDialog } from "../hooks/useDialog";
import { useDesktop } from "../hooks/useDesktop";
import { useEdgeSwipe } from "../hooks/useEdgeSwipe";
import { useGraphColumnCollapsed } from "../hooks/useGraphColumn";
import { useGraphWide, useGraphWideSplit } from "../hooks/useGraphWide";
import { useSidePanelCollapsed } from "../hooks/useSidePanel";
import { useSidebarCollapsed } from "../hooks/useSidebarCollapsed";
import { useWide } from "../hooks/useWide";
import { useSyncSocket } from "../hooks/useSyncSocket";
import DiscreetPill, { DiscreetFrame, useRevealed } from "../discreet/DiscreetPill";
import { useTellOpenNote } from "../discreet/openNote";
import { useUnnamedVault } from "../discreet/errorText";
import { goneVault, useDiscreet, useGoneWithVaults } from "../discreet/state";
import GraphColumn, { graphColumnId } from "../graph/GraphColumn";
import { FindBar } from "../note/NoteTools";
import { DeleteNoteDialog } from "../note/NoteView";
import SidePanel, { sidePanelId } from "../note/SidePanel";
import InstallHint from "../update/InstallHint";
import OfflineInvite from "../offline/OfflineInvite";
import PasswordChangedCopies from "../offline/PasswordChangedCopies";
import OfflineBar from "../offline/OfflineBar";
import { NEEDS_CONNECTION, openCopy } from "../offline/mode";
import UpdateBar from "../update/UpdateBar";
import { movedPath, useEditor, type Side } from "../state/editor";
import { useOfferedSources } from "../external/sources";
import { useSession } from "../state/session";
import { usePaletteShortcut } from "../palette/usePaletteShortcut";
import { useFindVaultShortcut } from "../search/useFindVaultShortcut";
import DeleteFileDialog from "../attachments/DeleteFileDialog";
import { useHomeNote } from "../vaults/homeNote";
import { forgetLastNote, keepLastNote, loadLastNote, ordinary, settleStart, startSettled, treeHas, useLastNote } from "./lastNote";
import Dock from "./Dock";
import VaultsList from "../vaults/VaultsList";
import type { MoveSubject } from "./MoveDialog";
import NewFolderDialog from "./NewFolderDialog";
import NewFromTemplateDialog from "../note/NewFromTemplateDialog";
import { templatesFolder } from "../note/templates";
import type { Period } from "../note/newFromTemplate";
import { usePeriodNote } from "../calendar/api";
import NewVaultDialog from "./NewVaultDialog";
import SkillsNotice from "./SkillsNotice";
import SharedBanner, { MemberNotices } from "./SharedBanner";
import StorageNotice from "./StorageNotice";
import TopBar, { graphToggleId, sidePanelToggleId, sidebarToggleId } from "./TopBar";
import TreeDrawer, { sidebarId, type DeleteSubject, type OnFlag, type VaultSheet } from "./TreeDrawer";
import { useVaultMenu } from "./vaultMenu";
import { useMoveToTrash } from "./useMoveToTrash";
import { useNoteActions } from "./useNoteActions";
import { useNoteMenuKey } from "./useNoteMenuKey";
import { startWrite } from "./ModeToggle";
import { useShortcutsKey } from "../shortcuts/useShortcutsKey";
import { useConsoleShortcut } from "./useConsoleShortcut";
import { carryScroll } from "./carriedScroll";
import { useOpenNote } from "./openInPane";
import Pane, { useNoteAccess } from "./Pane";
import { usePaneUrl } from "./usePaneUrl";
import DateDialog from "../calendar/DateDialog";
import HandoffDialogHost from "../handoff/HandoffDialog";
import AcceptHost from "../ai/AcceptPrompt";
import PromptHost from "../ai/PromptSheet";
import StudioHost from "../ai/Studio";
import TranslateHost from "../ai/TranslateSheet";
import { useFlagging } from "../flags/FlagMenu";
import { ShellRedirect, useShellNavigate } from "../windows/context";
import { isKey } from "../shortcuts/keys";
import TabRow from "../tabs/TabRow";
import { useClosedTabs, useFollowTabs, useTabActions, useTabKeys } from "../tabs/useTabs";
import { useTabs } from "../tabs/store";

// Loaded on first use, which keeps the main bundle small: upload, rename and move are seldom used, and search has
// its own sheet over the note.
const UploadSheet = lazy(() => import("../upload/UploadSheet"));
const DriveUpload = lazy(() => import("../drives/DriveUpload"));
// Its name field is focused on open, and iOS raises the keyboard only for a focus inside the tap: fetched ahead, and
// once loaded rendered directly (React.lazy would suspend on first render even then, mounting it in a later task).
let LoadedMoveDialog: (typeof import("./MoveDialog"))["default"] | null = null;
const loadMoveDialog = () =>
  import("./MoveDialog").then((m) => {
    LoadedMoveDialog = m.default;
    return m;
  });
const MoveDialog = lazy(loadMoveDialog);
const ArchiveSheet = lazy(() => import("./ArchiveSheet"));
const AddFrom = lazy(() => import("../external/AddFrom"));
const loadSearch = () => import("../search/SearchSheet");
const SearchSheet = lazy(loadSearch);
const Palette = lazy(() => import("../palette/Palette"));
const GraphDialog = lazy(() => import("../graph/GraphDialog"));
const CalendarPage = lazy(() => import("../calendar/CalendarPage"));
const BoardPage = lazy(() => import("../board/BoardPage"));

/** A vault's view the shell shows in the editor area instead of the notes (views in the editor area spec). */
type View = { kind: "calendar" | "board"; vault: string };

/** The search sheet didn't load: the dock's stand-in field lets go of the focus, so the keyboard goes down. */
function SearchLoadFailed({ onClose }: { onClose(): void }) {
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.dataset.focusReturn) active.blur();
  }, []);
  return <LoadFailedSheet onClose={onClose} />;
}

/** `/` without a last note, or asked for ("All vaults" in the switcher): the vaults, or the way to the first one. */
function VaultOverview({ onNewVault }: { onNewVault(): void }) {
  const { t } = useTranslation();
  const vaults = useShownVaults();
  // Why the shell came here, when a vault went from under a window (`useLeaveGoneVault`).
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const activeVault = useEditor((s) => s.activeVault);
  const open = (vault: string) => {
    useEditor.getState().setActiveVault(vault);
    useEditor.getState().setOverlay("tree");
  };

  if (vaults.isPending) return <div className="flex-1" />;
  if (vaults.isError) return <p className="flex-1 p-[1.375rem] text-text-body">{errorText(vaults.error)}</p>;
  if (vaults.data.length === 0) {
    return (
      <div className="flex flex-1 flex-col justify-center gap-4 px-[1.375rem]">
        <h1 className="text-[1.75rem] leading-tight font-bold text-text">{t("shell.treeDrawer.noVault")}</h1>
        <p className="text-text-body">{t("shell.overview.lead")}</p>
        <button type="button" onClick={onNewVault} className={primaryButtonClass}>
          {t("shell.overview.first")}
        </button>
      </div>
    );
  }
  // The copy's vaults, after an offline start, in one list, not as hers: it doesn't know whose they are, nor their
  // counts, sizes or members, which the Vaults list compares.
  const kept = vaults.data.filter((v) => v.fromCopy);
  if (kept.length === 0)
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-[1.375rem] pt-[1.375rem] pb-7">
        {notice && (
          <p role="status" className="text-text-body">
            {notice}
          </p>
        )}
        <VaultsList level={1} />
      </div>
    );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-[1.375rem] pt-[1.375rem] pb-7">
      <h1 className="text-[1.75rem] leading-tight font-bold text-text">{t("shell.vaultSwitcher.onDevice")}</h1>
      {notice && (
        <p role="status" className="mt-2 text-text-body">
          {notice}
        </p>
      )}
      <ul aria-label={t("shell.vaultSwitcher.onDevice")} className="mt-4 flex flex-col gap-2">
        {kept.map((v) => (
          <li key={v.name}>
            <button
              type="button"
              aria-current={v.name === activeVault ? "true" : undefined}
              onClick={() => open(v.name)}
              className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-[12px] border px-4 text-left focus-visible:outline-2 focus-visible:outline-accent ${
                v.name === activeVault ? "border-accent bg-accent/15 font-medium text-accent-text" : "border-line bg-surface text-text"
              }`}
            >
              <span className="truncate font-medium">{v.name}</span>
              <span className="flex-none font-mono text-[0.75rem] text-dim">{v.level === "read" ? t("shell.overview.readOnly") : null}</span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onNewVault} className={`${secondaryButtonClass} mt-4`}>
        {t("shell.vaultSwitcher.newVault")}
      </button>
    </div>
  );
}

/**
 * The side panel beside the open note. While it is written: the editor's text and caret, and a heading clicked takes
 * the caret there. Else the note as saved and where its reader is, and a heading clicked comes into view as from the
 * outline sheet.
 */
function NoteSidePanel({ path, hidden }: { path: string; hidden: boolean }) {
  const note = useNote(path);
  const live = useEditor((s) => (s.live?.path === path ? s.live : null));
  const reading = useEditor((s) => (s.reading?.path === path ? s.reading.line : 0));
  const shown = useEditor((s) => (s.shownText?.path === path ? s.shownText.text : null));
  const jump = (line: number) => {
    const { mode, goToLine, setScrollTarget } = useEditor.getState();
    if (mode === "write") goToLine?.(line);
    else setScrollTarget({ path, line });
  };
  return <SidePanel path={path} hidden={hidden} text={live?.text ?? shown ?? note.data?.content ?? ""} currentLine={live?.caretLine ?? reading} onJump={jump} />;
}

/** The signed-in app: top bar, the note (or the vaults), the dock, and the drawer and sheets over them. */
export default function MobileShell() {
  const { t } = useTranslation();
  const match = useMatch("/notes/:vault/*");
  const path = match ? pathFromRoute(match.params.vault!, match.params["*"]!) : null;
  const calendarMatch = useMatch("/calendar/:vault");
  const boardMatch = useMatch("/board/:vault");
  const view: View | null = calendarMatch ? { kind: "calendar", vault: calendarMatch.params.vault! } : boardMatch ? { kind: "board", vault: boardMatch.params.vault! } : null;
  const location = useLocation();
  // The right pane's note in the split view (`beside`): beside the left one from 1280 px on, else shown alone while it
  // has the focus (workspace spec, Widths). The URL says which notes are open, the store which pane is focused.
  const beside = path ? besideOf(location.search) : null;
  const wide = useWide();
  const focusedSide = useEditor((s) => s.focused);
  const split = wide && !!beside;
  // The focused pane's note: what the top bar, the dock, the palette's Note group and the side panel are about.
  const focusedPath = beside && focusedSide === "right" ? beside : path;
  // The discreet note on its way out: the route still names it until the navigation is in, and nothing shows it.
  const gone = useGoneWithVaults(focusedPath);
  // A missing note whose vault the list doesn't name (a hidden one's bookmark after a reload): its path isn't shown either.
  const unnamed = useUnnamedVault(focusedPath);
  const missing = useNoteMissing(focusedPath);
  // Picked, so that the editor's text published as it is typed (`live`) doesn't render the shell again on every key.
  const { recentPaths, overlay, mode, activeVault, upload, addFrom, noteTool, openUpload, setAddFrom, setOverlay, setActiveVault } = useEditor(
    useShallow(({ recentPaths, overlay, mode, activeVault, upload, addFrom, noteTool, openUpload, setAddFrom, setOverlay, setActiveVault }) => ({
      recentPaths,
      overlay,
      mode,
      activeVault,
      upload,
      addFrom,
      noteTool,
      openUpload,
      setAddFrom,
      setOverlay,
      setActiveVault,
    })),
  );
  const vaults = useVaults();
  // After an offline start, the vaults the copy holds: one of them is the active vault until the list is read.
  const shown = useShownVaults();
  const dockLevel = useLevel(activeVault);
  const offeredSources = useOfferedSources().sources;
  const createUntitled = useCreateUntitled();
  const periodNote = usePeriodNote(activeVault ?? "");
  const navigate = useNavigate();
  const overview = (location.state as { overview?: boolean } | null)?.overview === true;
  const userId = useSession((s) => s.user?.id ?? null);
  const discreetNames = useDiscreet((s) => s.names);
  // The last note of an ordinary vault is kept for the next start, once it has loaded; a discreet one never is, and
  // while one is open the kept path stays the last ordinary note.
  const loaded = useNoteLoaded(path);
  useEffect(() => {
    if (userId && path && loaded && ordinary(vaults.data, discreetNames, vaultOf(path))) void keepLastNote(userId, path);
  }, [userId, path, loaded, vaults.data, discreetNames]);
  // Read once the tab's opening of the user's copy is done: with the copy unlocked, the note is kept there.
  const keptNote = useLastNote(userId);
  useEffect(() => {
    if (userId && keptNote === undefined) void loadLastNote(userId, openCopy(userId));
  }, [userId, keptNote]);
  // It goes once its vault is no longer an ordinary one: marked discreet (here, or in another session: the list then
  // marks it or, hidden, leaves it out), removed, or no longer shared.
  useEffect(() => {
    if (userId && vaults.data && keptNote && !ordinary(vaults.data, discreetNames, vaultOf(keptNote))) void forgetLastNote(userId);
  }, [userId, vaults.data, discreetNames, keptNote]);
  // On start only, with no note in the address, and not when a vault was chosen before the shell was shown (Share's
  // "Open"). Read once per page load: once a note was shown or the start was decided, `/` is the vaults.
  const [chosen] = useState(() => useEditor.getState().activeVault !== null);
  const starting = !!userId && !startSettled(userId) && !chosen && !path && !view && !overview && !recentPaths.length;
  // Until it is read, the start waits as for the kept note's tree.
  const keptLoading = starting && keptNote === undefined;
  const kept = starting && vaults.data ? (keptNote ?? null) : null;
  const keptVault = kept !== null && ordinary(vaults.data, discreetNames, vaultOf(kept)) ? vaultOf(kept) : null;
  const keptTree = useTree(keptVault);
  const keptThere = !!keptVault && !!keptTree.data && treeHas(keptTree.data.root, kept!);
  // Settled with a note shown, or with the vault list in and nothing to open.
  useEffect(() => {
    if (path || view || (vaults.data && !keptVault && !keptLoading)) settleStart(userId);
  }, [path, view, vaults.data, keptVault, keptLoading, userId]);
  // A note that is gone opens its vault's root and is forgotten; with its tree unreadable for now, that vault's root
  // opens too, and the note stays kept for the next start.
  useEffect(() => {
    if (!keptVault || !(keptTree.data || keptTree.isError) || keptThere) return;
    if (keptTree.data) void forgetLastNote(userId);
    settleStart(userId);
    setActiveVault(keptVault);
  }, [keptVault, keptTree.data, keptTree.isError, keptThere, userId, setActiveVault]);
  // Until the tree says, the vaults aren't shown: they would flash before the note opens.
  const keptPending = keptLoading || (!!keptVault && !keptThere && keptTree.isPending);
  // With nothing else to show (no note, view or overview, no kept note on its way), the active vault's home note opens
  // (ADR 0120): at the start without a kept note.
  const idle = !path && !view && !overview && !recentPaths.length && !keptPending && !keptVault;
  const home = useHomeNote(idle ? activeVault : null).path;
  const shellNavigate = useShellNavigate();
  useEffect(() => {
    if (idle && home) shellNavigate(noteUrl(home), { replace: true });
  }, [idle, home, shellNavigate]);
  useSyncSocket();
  useTellOpenNote();
  const [vaultDialog, setVaultDialog] = useState(false);
  /** The folder a new folder goes into, while its dialog is open. */
  const [folderDialog, setFolderDialog] = useState<string | null>(null);
  // New note from template… (ADR 0122): the folder the note goes into, while its templates are listed.
  const [templateFolder, setTemplateFolder] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DeleteSubject | null>(null);
  const moveToTrash = useMoveToTrash(setDeleting, (p) => p === path || p === beside);
  const [moving, setMoving] = useState<MoveSubject | null>(null);
  /** The note whose date the date dialog gives or changes. */
  const [dating, setDating] = useState<string | null>(null);
  const [vaultSheet, setVaultSheet] = useState<VaultSheet | null>(null);
  // The vault the palette stands in, and its menu (UX package spec §9.2): held here, as its dialogs outlive the palette.
  const [paletteVault, setPaletteVault] = useState<string | null>(null);
  const paletteMenu = useVaultMenu(paletteVault, { say: (text) => showToast(text) });
  useEffect(() => {
    if (paletteMenu.error != null) showToast(errorText(paletteMenu.error));
  }, [paletteMenu.error]);
  // A sheet or dialog about a vault hidden again goes with it: its title and its answers name the note or the vault.
  useEffect(
    () =>
      useDiscreet.subscribe((s, previous) => {
        if (s.gone === previous.gone && s.names === previous.names) return;
        const gonePath = (path: string | null | undefined) => !!path && goneVault(s, vaultOf(path));
        setFolderDialog((folder) => (gonePath(folder) ? null : folder));
        setDeleting((subject) => (gonePath(subject?.path) ? null : subject));
        setMoving((subject) => (gonePath(subject?.path) ? null : subject));
        setDating((path) => (gonePath(path) ? null : path));
        setVaultSheet((sheet) => (sheet && goneVault(s, sheet.vault) ? null : sheet));
      }),
    [],
  );
  // The drawer opens over the note only, never over a sheet or dialog; a swipe closes it only while it is on top.
  const swipe = useEdgeSwipe(
    overlay === "tree",
    () => useEditor.getState().overlay === "none" && !topDialog() && setOverlay("tree"),
    () => topDialog()?.dataset.drawer !== undefined && setOverlay("none"),
  );

  // From the desktop breakpoint on, the tree is docked beside the note: collapsed or expanded, never an overlay.
  const docked = useDesktop();
  // Focus mode (the editor toolbar's) hides the columns beside the note without changing what each remembers.
  const focusMode = useEditor((s) => s.focusMode);
  const discreetShown = useRevealed();
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const [revealed, setRevealed] = useState(0);
  const toggleSidebar = useCallback(() => {
    // Hiding the tree that holds the focus would drop it to the page: it goes to the button that brings the tree back.
    if (!collapsed && document.getElementById(sidebarId)?.contains(document.activeElement)) document.getElementById(sidebarToggleId)?.focus();
    setCollapsed(!collapsed);
  }, [collapsed, setCollapsed]);

  // Docked, whatever opens the drawer (the title, the dock's Files, a vault picked or made) shows the sidebar
  // instead and takes the focus there, as the drawer would.
  useEffect(() => {
    if (!docked || overlay !== "tree") return;
    setOverlay("none");
    setCollapsed(false);
    setRevealed((n) => n + 1);
  }, [docked, overlay, setOverlay, setCollapsed]);
  useEffect(() => {
    if (!revealed) return;
    const sidebar = document.getElementById(sidebarId);
    (sidebar?.querySelector<HTMLElement>('[aria-current="page"]') ?? sidebar?.querySelector<HTMLElement>("[data-tree-row]"))?.focus();
  }, [revealed]);

  // Ctrl+Shift+E (Cmd+Shift+E on a Mac), E for Explorer as in VS Code: Ctrl+\ of other editors needs AltGr on German
  // and other layouts. Not while a dialog is open: the sidebar is behind it.
  useEffect(() => {
    if (!docked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !e.shiftKey || e.defaultPrevented) return;
      if (!isKey(e, "E", "KeyE")) return;
      if (topDialog()) return;
      e.preventDefault();
      toggleSidebar();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [docked, toggleSidebar]);

  // From 1280 px on, the side panel sits beside the open note (the focused pane's), collapsed or expanded: its links and
  // its outline are there and nowhere else. Not for a note on its way out, nor one whose path isn't shown (as for the top bar).
  const [panelCollapsed, setPanelCollapsed] = useSidePanelCollapsed();
  const shownNote = gone || (unnamed && missing) ? null : focusedPath;
  const sidePanel = wide && !!shownNote;
  const toggleSidePanel = useCallback(() => {
    if (!panelCollapsed && document.getElementById(sidePanelId)?.contains(document.activeElement)) document.getElementById(sidePanelToggleId)?.focus();
    setPanelCollapsed(!panelCollapsed);
  }, [panelCollapsed, setPanelCollapsed]);

  // Ctrl+Shift+O (Cmd+Shift+O on a Mac), O for the outline it holds. Not while a dialog is open: the panel is behind it.
  useEffect(() => {
    if (!sidePanel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !e.shiftKey || e.defaultPrevented) return;
      if (!isKey(e, "O", "KeyO")) return;
      if (topDialog()) return;
      e.preventDefault();
      toggleSidePanel();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sidePanel, toggleSidePanel]);

  // From 1920 px on (2880 px in the split view, two panes beside each other), the graph column sits after the side
  // panel: the focused pane's note in its graph, the other pane's named in its foot. Where no column fits, the graph is
  // a dialog; on a phone in read mode only, since in Write mode it would fight the keyboard and the caret.
  const graphWide = useGraphWide();
  const graphWideSplit = useGraphWideSplit();
  const [graphCollapsed, setGraphCollapsed] = useGraphColumnCollapsed();
  const graphColumn = !!shownNote && (split ? graphWideSplit : graphWide);
  // The other pane's note, for its ring and its distance line.
  const graphOther = split ? (focusedSide === "right" ? path : beside) : null;
  // The button and the shortcut: where no column fits, and on a phone in read mode only.
  const graphDialogAllowed = !!shownNote && !graphColumn && (docked || mode === "read");
  // The note whose graph the dialog shows: the one shown, or another one from its menu in the tree.
  const [graphDialog, setGraphDialog] = useState<string | null>(null);
  // Gone once the column fits for its note, not back when the window narrows again.
  useEffect(() => {
    if (graphDialog !== null && graphColumn && graphDialog === shownNote) setGraphDialog(null);
  }, [graphDialog, graphColumn, shownNote]);
  const toggleGraph = useCallback(() => {
    if (!graphCollapsed && document.getElementById(graphColumnId)?.contains(document.activeElement)) document.getElementById(graphToggleId)?.focus();
    setGraphCollapsed(!graphCollapsed);
  }, [graphCollapsed, setGraphCollapsed]);

  // Open graph… in the note's menus: the column where it shows that note, else the dialog; the tree's drawer makes way.
  const openGraph = useCallback(
    (note: string) => {
      if (graphColumn && note === shownNote) setGraphCollapsed(false);
      else {
        setGraphDialog(note);
        if (!docked) useEditor.getState().setOverlay("none");
      }
    },
    [graphColumn, shownNote, setGraphCollapsed, docked],
  );

  // Ctrl+Shift+G (Cmd+Shift+G on a Mac). Not while a dialog is open, the
  // graph's own included: Escape closes that.
  useEffect(() => {
    if (!graphColumn && !graphDialogAllowed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !e.shiftKey || e.defaultPrevented) return;
      if (!isKey(e, "G", "KeyG")) return;
      if (topDialog()) return;
      e.preventDefault();
      if (graphColumn) toggleGraph();
      else setGraphDialog(shownNote);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [graphColumn, graphDialogAllowed, toggleGraph, shownNote]);

  // Tabs (ADR 0138): they follow the shell's location on every width, and are shown and switched from the laptop's on.
  useFollowTabs(location, userId);
  useTabKeys(docked);
  useClosedTabs(useNoteMissing(path) ? path : null);
  const tabActions = useTabActions();
  const tabCount = useTabs((s) => s.tabs.length);

  usePaletteShortcut();
  useFindVaultShortcut();
  useConsoleShortcut();
  useShortcutsKey();

  // The URL says which notes are open, the left pane's and the right one's (`beside`); the store follows it when it
  // changes (a link, back and forward, a reload). Only then: after signing out, the store is empty while this URL is
  // still shown for a moment. Nor while the discreet vaults are being hidden: the note's URL is on its way out.
  useEffect(() => {
    if (!path || useDiscreet.getState().hiding) return;
    const { panes, openNote, closePane } = useEditor.getState();
    if (path !== panes.left.path) openNote(path, "read", "left");
    if (beside === (panes.right?.path ?? null)) return;
    if (beside) openNote(beside, "read", "right");
    else void closePane("right");
  }, [path, beside]);

  // A note named from its heading: the URL goes along, in the pane that shows it, unless the user has gone on to another
  // note meanwhile; the other pane stays.
  const shownPath = useRef({ path, beside });
  shownPath.current = { path, beside };
  useEffect(() => {
    const follow = (from: string, to: string) => {
      const { path, beside } = shownPath.current;
      if (path !== from && beside !== from) return;
      navigate(paneUrl(movedPath(path!, from, to), beside && movedPath(beside, from, to)), { replace: true });
    };
    useEditor.getState().setFollow(follow);
    return () => {
      if (useEditor.getState().follow === follow) useEditor.getState().setFollow(null);
    };
  }, [navigate]);
  const renaming = useEditor((s) => !!focusedPath && s.renaming.includes(focusedPath));
  const renameProblem = useEditor((s) => (s.renameProblem && s.renameProblem.path === s.currentPath ? s.renameProblem.text : null));

  // Fetched ahead, so the first tap on Search finds the sheet loaded, or nearly (see the dock's stand-in field), and
  // Rename or move finds its dialog loaded.
  useEffect(() => {
    void loadSearch().catch(() => {});
    void loadMoveDialog().catch(() => {});
  }, []);

  // A view's vault is the one the tree shows, as a note's is (a link from What's on, a bookmark).
  const viewVault = view?.vault ?? null;
  useEffect(() => {
    if (viewVault) setActiveVault(viewVault);
  }, [viewVault, setActiveVault]);

  // Skills sorts before Welcome, where a new user should start: the Skills vault only when there is no other.
  // The store's own value, not the render's: the effect above may have just opened a note in another vault (a deep link).
  useEffect(() => {
    if (!useEditor.getState().activeVault && shown.data?.length && !keptLoading)
      setActiveVault(keptVault ?? (shown.data.find((v) => v.fromCopy || v.kind !== "skills") ?? shown.data[0]).name);
  }, [activeVault, shown.data, setActiveVault, keptVault, keptLoading]);

  // A note the caller can't change (any more: her role was lowered) is only read (`useNoteAccess`; each pane ends Write
  // mode in it). The top bar's Write is the focused pane's, the split view's start the left one's.
  const { held, readOnly: readOnlyNote, needsConnection, banner } = useNoteAccess(focusedPath);
  const leftAccess = useNoteAccess(path);
  const leftRenaming = useEditor((s) => !!path && s.renaming.includes(path));
  // Nothing of a note on its way out with its vault hidden again, a refusal's sentence naming it neither.
  const vaultRefusal = focusedPath && vaults.data ? refusalOf(vaults.data.find((v) => v.name === vaultOf(focusedPath)), focusedPath) : null;
  const refusal = gone ? null : (held ?? vaultRefusal);
  // An article's own bar says why it isn't edited here, and offers what is: the banner says only what else holds it.
  const bannerRefusal = gone ? null : (banner ?? vaultRefusal);

  // A write the server refused for the level (a role lowered, the owner deactivated, the vault closing): the list is
  // read again, and the write actions and Write mode follow it.
  const queryClient = useQueryClient();
  // A read-only mark on a file (ADR 0147) is in its vault's tree: that is read again too.
  useEffect(
    () =>
      onRefusal((e) => {
        void queryClient.invalidateQueries({ queryKey: ["vaults"] });
        if (e.code === "protected") void queryClient.invalidateQueries({ queryKey: ["tree"] });
      }),
    [queryClient],
  );

  // The note's ⋯ and the tree's share one flag menu, and its message outlives both.
  const flagging = useFlagging();
  const flag: OnFlag = (note, chosen) => (chosen === undefined ? flagging.open(note) : void flagging.pick(note, chosen));
  const noteActions = useNoteActions(focusedPath, { onMove: setMoving, onDelete: moveToTrash, onDate: setDating, onFlag: flag, onGraph: shownNote && (docked || mode === "read") ? openGraph : undefined });
  useNoteMenuKey(focusedPath);
  const openInPane = useOpenNote();
  const paneUrlOf = usePaneUrl();

  // Split view: the left pane in Write mode where its note may be written, the right one the same note (its live
  // preview); the focus stays in the left pane's editor. Again, the right pane closes, saving first if it writes.
  const toggleSplit = () => {
    if (!path) return;
    if (beside) return void paneUrlOf.close("right");
    const { focus, openNote, mode } = useEditor.getState();
    focus("left");
    void openNote(path, "read", "right");
    navigate(paneUrl(path, path));
    if (!leftAccess.readOnly && !leftAccess.needsConnection && !leftRenaming && mode !== "write") startWrite();
  };

  // The notes change places, each with its mode and how far down it was; a new history entry, which Back takes back.
  const swapPanes = async () => {
    if (!path || !beside) return;
    carryScroll({ left: path, right: beside });
    if (await useEditor.getState().swapPanes()) navigate(paneUrl(beside, path));
  };

  // Ctrl+Alt+← / → focus the left or the right pane, and the focus goes into it: its editor where it writes. Ctrl on a
  // Mac too, never Cmd: Cmd+Option+← / → switch the browser's tabs there. Not over a dialog (the palette's too).
  useEffect(() => {
    if (!split) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.metaKey || !e.altKey || e.shiftKey || e.defaultPrevented) return;
      const side: Side | null = e.key === "ArrowLeft" ? "left" : e.key === "ArrowRight" ? "right" : null;
      if (!side || topDialog()) return;
      e.preventDefault();
      useEditor.getState().focus(side);
      const writes = useEditor.getState().panes[side]?.mode === "write";
      (writes ? document.getElementById("markdown-source") : document.querySelector<HTMLElement>(`[data-pane="${side}"]`))?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [split]);
  if (!path && !view && recentPaths.length && !overview) return <ShellRedirect to={noteUrl(recentPaths[0])} />;
  if (keptThere) return <ShellRedirect to={noteUrl(kept!)} />;

  /** A new note in `folder` (`/Work/projects`), or from a template chosen, opened in Write mode. */
  const newNote = (target: NewNote) =>
    createUntitled.mutate(target, {
      onSuccess: (created) => openInPane(created, { mode: "write" }),
    });
  /** Today's or this week's note of the vault (ADR 0123), opened in Write mode. */
  const openPeriod = (period: Period) =>
    periodNote.mutate(period, {
      onSuccess: (written) => openInPane(written.path, { mode: "write" }),
    });
  // From the dock: the open note's folder, or the root of the vault the drawer shows.
  const dockFolder = activeVault && (focusedPath && vaultOf(focusedPath) === activeVault ? folderOf(focusedPath) : `/${activeVault}`);
  // Below `write` the dock makes nothing, and the note can't be changed; the board's definition wants `maintain`.
  const dockWrites = !!dockFolder && atLeast(dockLevel, "write");
  // Add from… beside New note, where the server offers a source (external notes design §5.1): not into skills, where the
  // server takes no article.
  const dockAddFrom =
    dockFolder && dockWrites && offeredSources.length > 0 && !inSkills(vaults.data?.find((v) => v.name === vaultOf(dockFolder)), dockFolder) ? () => setAddFrom(dockFolder) : null;
  // On a phone the tree is a drawer: the frame and the pill go around and under the top bar instead (spec §3.7).
  const framed = discreetShown && !docked;
  /** What a pane needs of the shell: its dialogs, Split view in the left one's bar from 1280 px on, and its ✕. */
  const paneProps = (side: Side) => ({
    onMove: (path: string) => setMoving({ kind: "note", path }),
    onDelete: (path: string) => void moveToTrash({ kind: "note", path }),
    onSplit: wide && side === "left" ? { on: split, toggle: toggleSplit } : null,
    onClose: () => void paneUrlOf.close(side),
    onSwap: split && side === "left" ? () => void swapPanes() : null,
  });
  // Under the note, or under the focused pane in the split view.
  const footer = (
    <>
      {createUntitled.isError && (
        <p role="alert" className="mx-3 mb-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
          {errorText(createUntitled.error)}
        </p>
      )}
      {periodNote.isError && (
        <p role="alert" className="mx-3 mb-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
          {errorText(periodNote.error)}
        </p>
      )}
      {renameProblem && (
        <p role="alert" className="mx-3 mb-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
          {renameProblem}
        </p>
      )}
      {noteActions.notices}
      {path && mode === "read" && noteTool === "find" && <FindBar />}
      {(!path || mode === "read") && !(path && noteTool === "find") && (
        <Dock
          phone={!docked}
          newNote={dockFolder && dockWrites ? () => newNote(dockFolder) : null}
          newFolder={dockFolder && dockWrites ? () => setFolderDialog(dockFolder) : null}
          upload={dockFolder && dockWrites ? () => openUpload(dockFolder) : null}
          addFrom={dockAddFrom}
          noteActions={path ? noteActions.items : null}
        />
      )}
    </>
  );
  const treeProps = { onNewNote: newNote, onNewFromTemplate: setTemplateFolder, onNewFolder: setFolderDialog, onNewVault: () => setVaultDialog(true), onMove: setMoving, onDelete: moveToTrash, onVaultSheet: setVaultSheet, onDate: setDating, onFlag: flag, onGraph: openGraph };

  return (
    // Clipped, not hidden: what the note hides as `sr-only` (absolute: a footnotes heading, a missing link's word) is
    // placed against the shell, far below it in a long note, and a box that hides overflow can still be scrolled.
    // Bringing a heading near the note's end into view (the outline) scrolled it, pushing the whole app up.
    <div data-testid="shell" {...swipe} className="relative flex h-dvh flex-col overflow-clip bg-bg">
      {framed && <DiscreetFrame />}
      {/* No Write mode while the note is being named: a save would make it again at its old path. */}
      <TopBar
        path={shownNote}
        view={view && { vault: view.vault, label: t(view.kind === "calendar" ? "commands.vault.calendar" : "commands.vault.board") }}
        writable={!readOnlyNote && !renaming && !needsConnection}
        refusal={needsConnection ? NEEDS_CONNECTION : refusal}
        sidebar={docked ? { expanded: !collapsed, toggle: toggleSidebar } : null}
        sidePanel={sidePanel ? { expanded: !panelCollapsed, toggle: toggleSidePanel } : null}
        graph={
          graphColumn
            ? { expanded: !graphCollapsed, toggle: toggleGraph, dialog: false }
            : graphDialogAllowed
              ? { expanded: false, toggle: () => setGraphDialog(shownNote), dialog: true }
              : null
        }
      />
      {framed && (
        <div className="flex-none px-3 pt-2">
          <DiscreetPill />
        </div>
      )}
      <OfflineBar inShell />
      <UpdateBar />
      <MemberNotices />
      <StorageNotice />
      <SkillsNotice />
      <InstallHint />
      <OfflineInvite />
      <PasswordChangedCopies />
      {/* In the tab order the docked tree comes before the note, as it is shown: top bar, tree, note, dock. */}
      <div className="flex min-h-0 flex-1">
        {docked && <TreeDrawer docked hidden={collapsed || focusMode} {...treeProps} />}
        <div className="flex min-w-0 flex-1 flex-col">
          {docked && <TabRow />}
          <div className="pt-2 empty:hidden">
            <SharedBanner vault={focusedPath && !gone ? vaultOf(focusedPath) : activeVault} refusal={bannerRefusal} />
          </div>
          {/* One element and a pane by its key, whether split or not: the editor in a pane stays mounted as the split
              starts or ends and as the window crosses 1280 px, with its caret and what it holds unsaved. Below 1280 px
              the other pane is hidden, not gone: where it writes, its text stays with it. */}
          <main className={`flex min-h-0 flex-1 ${split ? "" : "flex-col"}`}>
            {view ? (
              <Suspense fallback={<div className="flex-1" />}>
                {view.kind === "calendar" ? <CalendarPage key={view.vault} vault={view.vault} /> : <BoardPage key={view.vault} vault={view.vault} />}
              </Suspense>
            ) : path ? (
              (beside ? (["left", "right"] as const) : (["left"] as const)).map((side) => (
                <Pane
                  key={side}
                  side={side}
                  path={side === "left" ? path : beside!}
                  split={split}
                  hidden={!split && !!beside && side !== focusedSide}
                  wide={wide}
                  panel={sidePanel}
                  {...paneProps(side)}
                >
                  {split && footer}
                </Pane>
              ))
            ) : keptPending ? (
              <div className="flex-1" />
            ) : (
              <VaultOverview onNewVault={() => setVaultDialog(true)} />
            )}
          </main>
          {!split && footer}
        </div>
        {sidePanel && <NoteSidePanel path={shownNote!} hidden={panelCollapsed || focusMode} />}
        {graphColumn && <GraphColumn path={shownNote!} otherPath={graphOther} hidden={graphCollapsed || focusMode} />}
      </div>

      {!docked && overlay === "tree" && <TreeDrawer {...treeProps} />}
      {graphDialog !== null && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setGraphDialog(null)} />}>
          <Suspense>
            <GraphDialog path={graphDialog} otherPath={graphDialog === shownNote ? graphOther : null} onClose={() => setGraphDialog(null)} />
          </Suspense>
        </LoadBoundary>
      )}
      {overlay === "search" && (
        <LoadBoundary fallback={<SearchLoadFailed onClose={() => setOverlay("none")} />}>
          <Suspense>
            <SearchSheet />
          </Suspense>
        </LoadBoundary>
      )}
      {overlay === "palette" && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setOverlay("none")} />}>
          <Suspense>
            <Palette
              note={focusedPath && !gone ? { path: focusedPath, items: noteActions.items } : null}
              onSplit={wide && path ? toggleSplit : null}
              tabs={
                docked && tabCount > 1
                  ? [
                      { label: t("tabs.next"), icon: ChevronRight, onSelect: () => tabActions.stepTab(1) },
                      { label: t("tabs.previous"), icon: ChevronLeft, onSelect: () => tabActions.stepTab(-1) },
                      { label: t("tabs.closeTab"), icon: X, onSelect: tabActions.closeActive },
                      { label: t("tabs.closeOthers"), icon: X, onSelect: tabActions.closeOtherTabs },
                    ]
                  : []
              }
              vault={paletteVault ? { name: paletteVault, items: paletteMenu.items } : null}
              onVault={setPaletteVault}
              create={[
                ...(dockFolder && dockWrites
                  ? [
                      entry("folder.new-note", () => newNote(dockFolder), { label: t("shell.treeTools.newNote") }),
                      entry("folder.new-from-template", () => setTemplateFolder(dockFolder), { label: t("palette.command.newFromTemplate") }),
                      ...(dockAddFrom ? [entry("folder.add-from", dockAddFrom, { needsConnection: true })] : []),
                      { label: t("palette.command.today"), icon: CalendarDays, onSelect: () => openPeriod("today") },
                      { label: t("palette.command.thisWeek"), icon: CalendarDays, onSelect: () => openPeriod("this-week") },
                    ]
                  : []),
                { label: t("shell.overview.newVault"), icon: Plus, onSelect: () => setVaultDialog(true) },
              ]}
            />
          </Suspense>
        </LoadBoundary>
      )}
      {overlay === "upload" && upload && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setOverlay("none")} />}>
          <Suspense>
            {isDrive(vaults.data?.find((v) => v.name === vaultOf(upload.folder))) ? (
              <DriveUpload folder={upload.folder} dropped={upload.dropped} />
            ) : (
              <UploadSheet folder={upload.folder} dropped={upload.dropped} start={upload.start} onWritten={upload.onWritten} />
            )}
          </Suspense>
        </LoadBoundary>
      )}
      {addFrom && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setAddFrom(null)} />}>
          <Suspense>
            <AddFrom folder={addFrom} onClose={() => setAddFrom(null)} />
          </Suspense>
        </LoadBoundary>
      )}
      {moving && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setMoving(null)} />}>
          {LoadedMoveDialog ? (
            <LoadedMoveDialog subject={moving} onClose={() => setMoving(null)} />
          ) : (
            <Suspense>
              <MoveDialog subject={moving} onClose={() => setMoving(null)} />
            </Suspense>
          )}
        </LoadBoundary>
      )}
      {noteActions.dialogs}
      {paletteMenu.dialogs}
      {vaultSheet && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setVaultSheet(null)} />}>
          <Suspense>
            <ArchiveSheet vault={vaultSheet.vault} onClose={() => setVaultSheet(null)} />
          </Suspense>
        </LoadBoundary>
      )}
      {deleting?.kind === "note" && <DeleteNoteDialog path={deleting.path} open={deleting.path === path || deleting.path === beside} onClose={() => setDeleting(null)} />}
      {deleting?.kind === "attachment" && (
        <DeleteFileDialog path={deleting.path} version={deleting.version} onDeleted={() => setDeleting(null)} onClose={() => setDeleting(null)} />
      )}
      {dating && <DateDialog path={dating} onClose={() => setDating(null)} />}
      <HandoffDialogHost />
      <TranslateHost />
      <PromptHost />
      <StudioHost />
      <AcceptHost />
      {flagging.element}
      {folderDialog && <NewFolderDialog parent={folderDialog} onClose={() => setFolderDialog(null)} />}
      {templateFolder && (
        <NewFromTemplateDialog
          folder={templateFolder}
          onPick={(template) => {
            setTemplateFolder(null);
            newNote({ folder: templateFolder, template });
          }}
          onNewTemplate={() => {
            setTemplateFolder(null);
            newNote(templatesFolder(vaultOf(templateFolder)));
          }}
          onClose={() => setTemplateFolder(null)}
        />
      )}
      {vaultDialog && (
        <NewVaultDialog
          onClose={() => setVaultDialog(false)}
          onCreated={(name) => {
            setVaultDialog(false);
            setActiveVault(name);
            setOverlay("tree");
          }}
        />
      )}
    </div>
  );
}
