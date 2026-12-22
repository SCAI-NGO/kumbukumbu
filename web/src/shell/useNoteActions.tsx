// SPDX-License-Identifier: AGPL-3.0-or-later
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { errorText } from "../api/error-text";
import { atLeast, isDrive, mayChange, roleOf, useDuplicateNote, notForAiSentence, useFileMarks, useIsArticle, useLevel, useNoteText, useSetNotForAi, useSetReadOnly, useTree, useVaults } from "../api/notes";
import { blameUrl, inVault, publishableAsNote, titleOf, vaultOf } from "../api/paths";
import { useOpenNote } from "./openInPane";
import { usePublication, usePublications, usePublishEnabled } from "../api/publications";
import { useFavourites } from "../api/favourites";
import { useSeenOnOpen } from "../watch/api";
import { useWatchItem } from "../watch/WatchItem";
import { entry } from "../commands/registry";
import { driveItems, useDriveWrites } from "../drives/files";
import { LoadBoundary, LoadFailedSheet } from "../components/AppError";
import { topDialog } from "../hooks/useDialog";
import type { MenuItem } from "../components/Menu";
import { useNoteEntry } from "../calendar/api";
import { calendarItems, useRemoveFromCalendar, useTaskSwitch } from "../calendar/DateDialog";
import { goneVault, useDiscreet } from "../discreet/state";
import { useFlag } from "../flags/api";
import { flagItem } from "../flags/flagItem";
import { flaggable } from "../flags/FlagMenu";
import DuplicateNotice from "../note/DuplicateNotice";
import { parseProperties, splitFrontmatter } from "../note/properties";
import { useNotKeptHere } from "../offline/writing";
import { staleNotes } from "../palette/rows";
import { previewSide, useEditor } from "../state/editor";
import { exportWord, wordTitle } from "../print/exportWord";
import { printNote } from "../print/printing";
import { setPropertiesHidden, usePropertiesHidden } from "../note/propertiesOpen";
import { exportNotebook } from "../jupyter/useNotebook";
import { handoffable, openHandoff } from "../handoff/store";
import { runAll, runOutOfDate, useRunAll } from "../python/runAll";
import { toggleVariables } from "../python/VariablesPanel";
import { useMarking } from "./ConfirmMark";
import { copyItems, noteNames } from "./copyItems";
import type { MoveSubject } from "./MoveDialog";
import { trashItem, type DeleteSubject, type OnFlag } from "./TreeDrawer";
import { publishingItems } from "./publishingItems";
import { useCopied } from "./useCopied";
import { useHomeNote, useSetHomeNote } from "../vaults/homeNote";
import { i18n } from "../i18n/i18n";

const HistorySheet = lazy(() => import("../note/HistorySheet"));
const PublishDialog = lazy(() => import("./PublishDialog"));
const PresentationView = lazy(() => import("../present/Presentation"));

/** The 1-based source line of the first block of the open note still on screen, in the focused pane where there are two. */
function lineInView(): number {
  const pane = document.querySelector<HTMLElement>('[data-pane][aria-current="true"]');
  const top = Math.max(pane?.getBoundingClientRect().top ?? 0, 0);
  const block = [...(pane ?? document).querySelectorAll<HTMLElement>("article [data-line]")].find((el) => el.getBoundingClientRect().bottom > top);
  return block ? Number(block.dataset.line) : 1;
}

const noteFavourite = (path: string) => ({ kind: "note", vault: vaultOf(path), path: inVault(path) });

/** What the shell shares with the tree's menus: their dialogs for moving, deleting, dating and flagging. */
export interface NoteActionsShell {
  onMove(subject: MoveSubject): void;
  onDelete(subject: DeleteSubject): void;
  onDate(path: string): void;
  onFlag: OnFlag;
  /** Shows the note's graph; absent where the graph isn't offered (a phone in Write mode). */
  onGraph?(path: string): void;
}

/**
 * The open note's actions, one list for every place that offers them, with the items that fit the mode. `notices` go
 * with the shell's other messages above the dock; `dialogs` are what the items open, rendered once by the shell.
 */
export function useNoteActions(path: string | null, shell: NoteActionsShell): { items: MenuItem[]; notices: ReactNode; dialogs: ReactNode } {
  const mode = useEditor((s) => s.mode);
  // The split view's live preview focused (workspace spec §3): its text is the editor's beside it, so nothing here
  // writes the note but what saves the editor's text first (Duplicate) or follows it (Rename or move, Delete).
  const preview = useEditor((s) => previewSide(s) === s.focused);
  const noteLevel = useLevel(path && vaultOf(path));
  const vaults = useVaults();
  // The note's vault's tree, which says whether its bare name is unique for Copy link. The drawer reads the same
  // query; read here it is also there before the drawer was first opened, so Copy link gives the same form either way.
  const noteTree = useTree(path ? vaultOf(path) : null);
  const noteNamesInVault = useMemo(() => noteTree.data && noteNames(noteTree.data.root), [noteTree.data]);
  const favourites = useFavourites();
  const watchItem = useWatchItem();
  // The note shown is seen: its watch, or a watched folder above it, stops counting its changes (ADR 0139).
  useSeenOnOpen(path);
  const copied = useCopied("mx-3 mb-2");
  const noteText = useNoteText(path);
  const renaming = useEditor((s) => !!path && s.renaming.includes(path));
  const [history, setHistory] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<string | null>(null);
  /** The note presented, and the line whose slide it starts at (0 for the first, or the one in view). */
  const [presenting, setPresenting] = useState<{ path: string; text: string; line: number } | null>(null);
  const duplicating = useDuplicateNote();
  /** The copy just made, whose notice is up. */
  const [copy, setCopy] = useState<string | null>(null);
  const failedCopy = useRef<{ of?: string; reset(): void }>({ reset: () => {} });
  failedCopy.current = { of: duplicating.variables, reset: duplicating.reset };
  // A copy that answers after its vault was hidden (made once the save before it was done) is said nowhere either.
  const copyHidden = useDiscreet((s) => !!copy && goneVault(s, vaultOf(copy)));
  const failureHidden = useDiscreet((s) => !!duplicating.variables && goneVault(s, vaultOf(duplicating.variables)));
  // A sheet, dialog or notice about a vault hidden again goes with it: its title and its answers name the note.
  useEffect(
    () =>
      useDiscreet.subscribe((s, previous) => {
        if (s.gone === previous.gone && s.names === previous.names) return;
        const gonePath = (path: string | null) => !!path && goneVault(s, vaultOf(path));
        setHistory((path) => (gonePath(path) ? null : path));
        setPublishing((path) => (gonePath(path) ? null : path));
        setPresenting((p) => (gonePath(p?.path ?? null) ? null : p));
        setCopy((path) => (gonePath(path) ? null : path));
        if (gonePath(failedCopy.current.of ?? null)) failedCopy.current.reset();
      }),
    [],
  );

  // Only the owner publishes, only while the server does, and a published note has its bar instead (publish spec §3.11).
  const publishEnabled = usePublishEnabled();
  const noteVault = path ? vaults.data?.find((v) => v.name === vaultOf(path)) : undefined;
  // A drive's file is her own, but nothing of a drive is published or marked (WebDAV drives design §6.1, §7).
  const ownNote = !!noteVault && noteVault.owner == null && !isDrive(noteVault);
  // Her marks, which keep working while publishing is switched off (spec §3.6, decision 20), and what is published.
  const publications = usePublications(noteVault?.name ?? "", ownNote).data;
  // Not in Write mode: publishing, as History's restore and Add property, acts on the saved text while unsaved text is on screen.
  const published = !!publications?.publications.some((p) => p.path === path);
  const mayPublish = mode === "read" && !preview && ownNote && publishEnabled === true && publications !== undefined && !published && publishableAsNote(noteVault, path ?? "");
  // Its link, as the bar copies it: for the owner only, and only while the server publishes, as switched off the link
  // reads nothing. The bar's query, so a published note makes no second request; its answer is cached for the bar
  // whatever the switch says, so the conditions are checked here too.
  const mayCopyLink = ownNote && published && publishEnabled === true;
  const link = usePublication(path ?? "", mayCopyLink).data?.link;
  const publishedLink = mayCopyLink ? link : undefined;
  const marking = useMarking(publications?.publications.map((p) => p.path));
  const publishingActions =
    path && ownNote
      ? publishingItems({ path, note: true, marks: publications?.unpublishable, mayPublish, onPublish: () => setPublishing(path), onMark: (marked) => marking.mark(path, marked) })
      : [];

  // The note's header line asks the calendar about the note shown; its menu takes the same answer, asking nothing itself.
  const dated = useNoteEntry(path, false);
  const removeDate = useRemoveFromCalendar(copied.say);
  const switchTask = useTaskSwitch(copied.say);
  const noteChanges = !!path && mayChange(noteLevel, path);
  // A read-only mark on the note (ADR 0147): what would change it stays in the menu, disabled, with whose mark it is.
  const marks = useFileMarks(path);
  // An article's text is its source's (mount vaults design §3.3): renamed, moved and trashed, but nothing written into it.
  const article = useIsArticle(path);
  // Offline, it isn't moved, renamed or trashed: the server relinks it at once when it is (external notes design §6).
  const moves = article ? i18n.t("external.movesNeedConnection") : true;
  const guarded = (items: MenuItem[]) => (marks.sentence ? items.map((item) => ({ ...item, disabled: true, title: marks.sentence! })) : items);
  const setReadOnly = useSetReadOnly();
  // Her own mark, a switch; the owner's or the vault's shows on and locked, as she can't clear it here.
  const readOnlyItem =
    path && noteVault && !noteVault.pending && (atLeast(roleOf(noteVault), "write") || !!marks.sentence)
      ? [
          entry("file.read-only", () => setReadOnly.mutate({ path, readOnly: !marks.mine }, { onSuccess: (view) => copied.say(i18n.t(view.readOnlyMine ? "api.protection.marked" : "api.protection.cleared")), onError: (e) => copied.say(e.message) }), {
            checked: !!marks.sentence,
            disabled: setReadOnly.isPending || (!marks.mine && !!marks.sentence),
            title: marks.sentence ?? undefined,
            needsConnection: true,
          }),
        ]
      : [];
  // Her own Not for AI mark (ADR 0148), a switch beside it: hidden from her agents, or from every agent if it is the owner's.
  const setNotForAi = useSetNotForAi();
  const notForAiMarked = marks.notForAi.mine || marks.notForAi.owner;
  const notForAiItem =
    path && noteVault && !noteVault.pending && (atLeast(roleOf(noteVault), "write") || notForAiMarked)
      ? [
          entry("file.not-for-ai", () => setNotForAi.mutate({ path, notForAi: !marks.notForAi.mine }, { onSuccess: (view) => copied.say(i18n.t(view.notForAiMine ? "api.protection.notForAi.marked" : "api.protection.notForAi.cleared")), onError: (e) => copied.say(e.message) }), {
            checked: notForAiMarked,
            disabled: setNotForAi.isPending || (!marks.notForAi.mine && notForAiMarked),
            title: notForAiSentence(marks.notForAi, noteVault),
            needsConnection: true,
          }),
        ]
      : [];
  // The vault's home note (ADR 0120): the same for every member, so only those who may maintain the vault choose it.
  const home = useHomeNote(path && /\.md$/i.test(path) && !inVault(path).startsWith("_archive/") ? vaultOf(path) : null);
  const setHome = useSetHomeNote(path ? vaultOf(path) : "");
  const homeItem =
    path && home.path !== undefined
      ? [
          entry("note.home", () => setHome.mutate(home.path === path ? null : path), {
            checked: home.path === path,
            needsConnection: true,
            ...(atLeast(noteLevel, "maintain") ? {} : { disabled: true, title: i18n.t("vaults.home.onlyMaintainers") }),
          }),
        ]
      : [];
  // Offline in a vault this device doesn't keep, every change needs a connection: dimmed, with the reason.
  const notKept = useNotKeptHere(path);
  const needing = (items: MenuItem[]) => (notKept ? items.map((item) => ({ ...item, needsConnection: true })) : items);
  // The note's properties show in a box with + Add property when it has keys to show; without (no frontmatter, an
  // empty one, or one that can't be read) the note's ⋯ offers it.
  const shownFrontmatter = noteText === undefined ? undefined : splitFrontmatter(noteText).frontmatter;
  const boxless = noteText !== undefined && !(shownFrontmatter != null && parseProperties(shownFrontmatter)?.length);

  // The copy is made of the text as it is shown: in Write mode what is unsaved is saved first, without ending Write
  // mode. A failed save copies nothing; the editor says why, as for any save. The original stays open.
  const openNote = useOpenNote();
  const navigate = useNavigate();
  const duplicate = async (path: string) => {
    duplicating.reset();
    const save = useEditor.getState().beforeRead;
    if (save && !(await save({ reread: false }))) return;
    setCopy(null);
    // A copy whose vault was hidden meanwhile gets no notice, also none waiting for the vault to be shown again.
    duplicating.mutate(path, { onSuccess: (copy) => !goneVault(useDiscreet.getState(), vaultOf(copy)) && setCopy(copy) });
  };

  // In Read mode, as Find: the saved text is what is shown. Not in the live preview, whose text is the editor's.
  const mayPresent = !!path && mode === "read" && !preview && noteText !== undefined;
  const present = useRef<(fromView: boolean) => void>(() => {});
  present.current = (fromView) => {
    if (!path || noteText === undefined) return;
    // Full screen asked for here, within the key press or the tap: the browser grants it only then. Where it doesn't
    // (a phone's Safari), the presentation covers the window.
    document.documentElement.requestFullscreen?.().catch(() => {});
    setPresenting({ path, text: noteText, line: fromView ? lineInView() : 0 });
  };
  // F5 from the first slide, Shift+F5 from the one in view, as presentation programs have it; the page isn't reloaded.
  // Not over a dialog, nor while typing somewhere.
  useEffect(() => {
    if (!mayPresent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "F5" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || topDialog()) return;
      e.preventDefault();
      present.current(e.shiftKey);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mayPresent]);

  const hidden = usePropertiesHidden();
  const hidePropertiesEntry = entry(hidden ? "note.show-properties" : "note.hide-properties", () => setPropertiesHidden(!hidden));
  // The blocks register in Read mode only, where they show their bar.
  const python = useRunAll(path);
  // Asked by the note's header already; read here for the swatches' ring. A drive's files have none (WebDAV drives design §6.1).
  const drive = isDrive(noteVault);
  const driveWrites = useDriveWrites(noteVault);
  const flag = useFlag(path && flaggable(path) && !drive ? path : null).data?.flag;
  // The blocks of UX package spec §1: open and view, copy, organise, publish, and Move to trash last, alone and in red.
  const items: MenuItem[] = path
    ? [
        ...(mode === "read"
          ? [
              entry("note.find", () => useEditor.getState().setNoteTool("find")),
              // Not in the preview: a version restored would go under the editor's text.
              ...(preview || drive ? [] : [entry("note.history", () => setHistory(path), { needsConnection: true })]),
              // Read mode only, as Note history: the window shows the server's state, which could lag behind the editor's.
              entry("note.blame", () => navigate(blameUrl(path)), { needsConnection: true }),
              hidePropertiesEntry,
            ]
          : []),
        ...(path && python.blocks > 0 ? [entry("note.run-python", () => void runAll(path), { disabled: python.going })] : []),
        ...(path && python.stale > 0 ? [entry("note.run-python-stale", () => void runOutOfDate(path), { disabled: python.going })] : []),
        // The note's Python variables under its bar, as the bar's button opens them (Python session tools spec §4).
        ...(path && python.blocks > 0 ? [entry("note.python-variables", () => toggleVariables(path))] : []),
        ...(mayPresent ? [entry("note.present", () => present.current(false), { in: "note" })] : []),
        // As Start presentation: the note as Read mode shows it.
        ...(mayPresent ? [entry("note.print", () => void printNote(titleOf(path)))] : []),
        // As Print: what Read mode shows, the note's properties left out (ADR 0142).
        ...(mayPresent ? [entry("note.export-word", () => void exportWord(wordTitle(titleOf(path), noteText ?? null)))] : []),
        ...(mayPresent ? [entry("note.export-ipynb", () => void exportNotebook(path, noteText!))] : []),
        ...(shell.onGraph ? [entry("note.graph", () => shell.onGraph!(path))] : []),
        ...copyItems(path, noteNamesInVault, true, noteVault?.id, copied.copy),
        ...(publishedLink ? [entry("note.copy-published-link", () => copied.copy(publishedLink))] : []),
        // Once the list is read: a change before would replace it. The change lets go of the vault's favourites whose note is gone.
        // None for an archived note: the server takes none.
        ...(favourites.ready && !inVault(path).startsWith("_archive/")
          ? [
              entry(
                favourites.has(noteFavourite(path)) ? "note.unfavourite" : "note.favourite",
                () => favourites.toggle(noteFavourite(path), noteTree.isSuccess ? staleNotes(favourites.list, new Map([[vaultOf(path), { tree: noteTree.data, at: noteTree.dataUpdatedAt }]])) : []),
                // The favourites are the account's, kept on the server.
                { needsConnection: true },
              ),
            ]
          : []),
        ...watchItem(path, "note"),
        ...homeItem,
        ...readOnlyItem,
        ...notForAiItem,
        ...(noteChanges
          ? needing([
              // Not while it is being named from its heading: a name given by hand must not lose that race. No copy of
              // an archived note: it would be archived too.
              // Offline, the copy can make, change and trash notes, nothing else (offline mode design §3, §4.9). No copy
              // of an article: one without its source would be hers to take to any vault (mount vaults design §3.2).
              ...(renaming || inVault(path).startsWith("_archive/") || article ? [] : [entry("note.duplicate", () => void duplicate(path), { needsConnection: true })]),
              ...(renaming ? [] : guarded([entry("file.rename", () => shell.onMove({ kind: "note", path }), { in: "note", needsConnection: moves })])),
              ...(preview || marks.sentence || article
                ? []
                : [
                    ...(flaggable(path) ? [flagItem(flag, (chosen) => shell.onFlag(path, chosen), () => shell.onFlag(path))] : []),
                    ...calendarItems(path, dated, shell.onDate, removeDate, switchTask),
                    // The hand-off is written by the server, as the calendar's keys are.
                    ...(handoffable(path) ? [entry("note.handoff", () => openHandoff(path), { needsConnection: true })] : []),
                  ]),
              ...(boxless && mode === "read" && !preview && !marks.sentence && !article ? [entry("note.add-property", () => useEditor.getState().setNoteTool("addProperty"))] : []),
            ])
          : []),
        ...(drive ? driveItems(path, driveWrites && !marks.sentence) : []),
        ...publishingActions,
        ...(noteChanges ? needing(guarded([{ ...trashItem(ownNote && published, () => shell.onDelete({ kind: "note", path }), "note"), ...(article ? { needsConnection: moves } : {}) }])) : []),
      ]
    : [];

  const notices = (
    <>
      {favourites.error && (
        <p role="alert" className="mx-3 mb-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
          {favourites.error}
        </p>
      )}
      {setHome.isError && (
        <p role="alert" className="mx-3 mb-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
          {errorText(setHome.error)}
        </p>
      )}
      {marking.error && (
        <p role="alert" className="mx-3 mb-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
          {errorText(marking.error)}
        </p>
      )}
      {duplicating.isError && !failureHidden && (
        <p role="alert" className="mx-3 mb-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
          {errorText(duplicating.error)}
        </p>
      )}
      {copy && !copyHidden && (
        <DuplicateNotice
          key={copy}
          name={copy.slice(copy.lastIndexOf("/") + 1)}
          onOpen={() => {
            setCopy(null);
            openNote(copy);
          }}
          onClose={() => setCopy(null)}
        />
      )}
      {copied.status}
    </>
  );

  const dialogs = (
    <>
      {history && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setHistory(null)} />}>
          <Suspense>
            <HistorySheet path={history} onClose={() => setHistory(null)} />
          </Suspense>
        </LoadBoundary>
      )}
      {marking.question}
      {presenting && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setPresenting(null)} />}>
          <Suspense>
            <PresentationView path={presenting.path} text={presenting.text} line={presenting.line} onClose={() => setPresenting(null)} />
          </Suspense>
        </LoadBoundary>
      )}
      {publishing && (
        <LoadBoundary fallback={<LoadFailedSheet onClose={() => setPublishing(null)} />}>
          <Suspense>
            <PublishDialog path={publishing} onClose={() => setPublishing(null)} />
          </Suspense>
        </LoadBoundary>
      )}
    </>
  );

  return { items, notices, dialogs };
}
