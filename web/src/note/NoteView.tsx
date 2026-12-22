// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/user-client/src/routes/app/projects/file.tsx)
import { lazy, Suspense, useCallback, useContext, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Copy, Pencil, X } from "lucide-react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { deviceOf } from "../api/activity";
import { errorText, isNotFound } from "../api/error-text";
import { collectFromDrop } from "../upload/collectFiles";
import type { NoteVersion } from "../api/history";
import { isDrive, mayChange, useBacklinks, useFileMarks, useSourceType, useMayChange, useCreateNote, useDeleteNote, useLevel, useLinks, useNote, useSaveNote, useVaults, treeQuery, type TreeView } from "../api/notes";
import { boardUrl, crumbOf, folderOf, noteUrl, titleOf, vaultOf } from "../api/paths";
import { useNotRelated } from "../api/similar";
import { usePublications } from "../api/publications";
import { useDriveFolders } from "../drives/files";
import { LoadBoundary, LoadFailedSheet, RenderBoundary } from "../components/AppError";
import { dangerButtonClass, secondaryButtonClass } from "../components/form";
import { topDialog, useDialog } from "../hooks/useDialog";
import { isKey } from "../shortcuts/keys";
import { isReplaceKey } from "../find/keys";
import { useErrorTextFor, useUnnamedVault } from "../discreet/errorText";
import { previewSide, useEditor, writingSide, type Live, type Side } from "../state/editor";
import TagChip from "../tags/TagChip";
import { frontmatterTags } from "../tags/tags";
import PresenceLine, { useEditingPresence } from "./PresenceLine";
import PublicationBar from "./PublicationBar";
import AgentBanner, { ago, shownWriter, useAgentChange, useAgentHighlight } from "./AgentBanner";
import { storedAutoRefresh } from "./autoRefresh";
import { BarButton, ChangeText, ElsewhereBar, GoneText, useChangedElsewhere, useTimeout } from "./ChangedElsewhere";
import { changedLines } from "./lineDiff";
import { clickToSource, lineStart } from "./clickToSource";
import { ReadActionsContext, type ReadActions } from "./ReadActions";
import { formulaOffset } from "./readActions";
import { noteNames, wikiLinkText } from "../shell/copyItems";
import { PointMenu, type MenuPoint } from "../components/PointMenu";
import BacklinksList from "./BacklinksList";
import { findBlock } from "./blocks";
import { NoteQuery, readQuery } from "../queries/noteQuery";
import MarkdownView, { type Highlight } from "./MarkdownView";
import { OutlineSheet } from "./NoteTools";
import { atxHeading, headingLine, outline } from "./outline";
import { maskedBody } from "./comments";
import AddPropertyDialog, { type AddRefusal, type AddSaid } from "./AddPropertyDialog";
import { addProperty, findPropertyBlocks, frontmatterUnreadable, moveToProperties, type PropertyBlock } from "./frontmatterText";
import { parseProperties, splitFrontmatter } from "./properties";
import PropertyHint, { type MoveSaid } from "./PropertyHint";
import { usePropertiesHidden, useStoredOpen } from "./propertiesOpen";
import { ExcalidrawCard, isExcalidraw } from "./otherTools";
import { WordCountLine } from "./WordCount";
import { unfoldAround } from "./sectionFolds";
import PropertyTypeMenu from "../queries/edit/PropertyTypeMenu";
import { BaseYamlError, editBaseBlock, editFrontmatter, removeIn, setIn } from "../queries/edit/baseYaml";
import { withViewChart } from "../queries/resultChart";
import type { ChartSettings } from "./blocks/chartSettings";
import { declaredTypes, isBuiltIn, misfitsOf, uiTypeOf, useVaultPropertiesPort, type Misfit, type VaultProperty } from "../queries/edit/vaultProperties";
import { foldCase } from "eidolon-core/links/text";
import { taskToggle } from "./taskToggle";
import { commentTitle, commentToggle, insertComment } from "./commentCallout";
import CommentButton from "./CommentButton";
import CommentDialog from "./CommentDialog";
import { createdPath } from "./wikiLinks";
import { registerScrollTop, takeRestore } from "../update/apply";
import BoardLine from "../board/BoardLine";
import { boardCard } from "../board/cardLine";
import { afterEntryWrite, editorSettled, UNSAVED, useNoteEntry } from "../calendar/api";
import { DriveBar, DriveReadFailed, DriveReadOnlyLine, driveUnreachable } from "./DriveLines";
import EntryLine from "../calendar/EntryLine";
import BackLink from "../calendar/BackLink";
import { cameFromOf } from "../calendar/backLink";
import { isFlag } from "../flags/api";
import FlagLine from "../flags/FlagLine";
import { useKeptWritable, useNotKeptHere } from "../offline/writing";
import { useOffline } from "../offline/mode";
import ArticleBar, { ArticleAttribution } from "../wikipedia/ArticleBar";
import { useArticleState, useArticleText } from "../wikipedia/api";
import ZoteroBar from "../zotero/ZoteroBar";
import { useZoteroState } from "../zotero/api";
import QueryEditorDialog from "../queries/edit/QueryEditor";
import { startWrite } from "../shell/ModeToggle";
import { carriedTo, dropCarried } from "../shell/carriedScroll";
import { noteFailed } from "../shell/lastNote";
import { useSession } from "../state/session";
import { PaneSide, useOpenNote } from "../shell/openInPane";
import { useNotePython } from "../python/useNotePython";
import ReadAloud from "../voice/ReadAloud";
import { sourceScroller } from "./sourceArea";
import { readingLine } from "./readingLine";

// Write mode (the editor, its toolbar and the [[ list) is loaded apart from reading; fetched ahead once a note is
// shown, so switching to Write rarely waits.
// React.lazy suspends on first render even when the module is in already, which would mount the editor in a later
// task, outside the tap on Write (iOS then raises no keyboard): once loaded, the editor is rendered directly.
let LoadedEditor: (typeof import("./MarkdownEditor"))["default"] | null = null;
const loadEditor = () =>
  import("./MarkdownEditor").then((m) => {
    LoadedEditor = m.default;
    return m;
  });
const LazyEditor = lazy(loadEditor);

/** Write mode didn't load: the Write button's stand-in field lets go of the focus, so the keyboard goes down. */
function EditorLoadFailed() {
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.dataset.standIn !== undefined) active.blur();
  }, []);
  // Ends Write mode where it is, which may be the pane that isn't focused.
  return <LoadFailedSheet onClose={() => void useEditor.getState().endWrite()} />;
}

/** Links, task boxes, buttons, the properties box and what else answers a click of its own: no Write mode from these. */
// A formula has its own: its menu (read view actions spec).
const OWN_CLICK = "a, button, input, label, select, summary, textarea, [role=button], [role=checkbox], [data-properties], .katex";

/** How long a plain click waits for a second one before it starts Write mode: a double click selects a word. */
const DOUBLE_CLICK_MS = 200;

/** What a formula wears for a moment once its LaTeX is copied. */
const COPIED = ["rounded-[4px]", "outline-2", "outline-offset-2", "outline-accent"];

/** How long the typing pauses before the live preview shows what was typed. */
const PREVIEW_PAUSE_MS = 250;

/** The editor's live text where the pane on `side` is its live preview, on `path`. */
const liveFor = (s: ReturnType<typeof useEditor.getState>, side: Side, path: string) => (previewSide(s) === side && s.live?.path === path ? s.live : null);

/** Find in the note, as the pane that isn't focused has it: nothing looked for. */
const idleFind = { query: "", index: 0, count: 0 };

/** One write of the note: a version alone may come back (a restore), its time doesn't. */
const versionKey = (v: { version: string; lastWriteAt: string }) => `${v.version}@${v.lastWriteAt}`;

/** What a rewrite of the note's properties came to: written, refused by the change, or stopped with a sentence. */
type Rewritten<R> = { written: true } | { refused: R; version: string } | { text: string; version: string };

/**
 * Whether the body opens with its own H1, ATX (`# Title`) or setext (`Title` over `===`). The frontmatter's lines
 * are empty in it; leading blank lines go, but not indentation: four spaces make a code block, not a heading. An
 * empty ATX H1 (a new note's `# `) is none: the page would show no title at all.
 */
export const startsWithH1 = (body: string) => {
  const first = body.replace(/^(?:[ \t]*\r?\n)+/, "");
  const atx = atxHeading(first.split("\n", 1)[0].replace(/\r$/, ""));
  return (atx?.level === 1 && !!atx.text && !/^#+$/.test(atx.text)) || /^ {0,3}\S.*\r?\n {0,3}=+[ \t]*\r?$/.test(first.split("\n").slice(0, 2).join("\n"));
};

/** The notice under the title: a write that lost to a newer version, one that failed, or a link to a block or heading the note lacks. */
type Notice = { kind: "conflict" } | { kind: "error"; text: string } | { kind: "block"; id: string } | { kind: "heading"; address: string };

// Headings only: the note's other blocks carry `data-line` too.
const headingLines = "h1[data-line], h2[data-line], h3[data-line], h4[data-line], h5[data-line], h6[data-line]";
const FLASH_MS = 1_600;

/**
 * What draws late above `target` (a diagram, an embed) moves it after the jump: while it is lit, it is centred again
 * whenever the article changes size, until the user scrolls themself. Gives what stops it.
 */
function keepCentred(article: HTMLElement, target: HTMLElement): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  const observer = new ResizeObserver(() => target.scrollIntoView({ block: "center" }));
  const byUser = ["wheel", "touchstart", "keydown", "mousedown"] as const;
  const stop = () => {
    observer.disconnect();
    for (const type of byUser) window.removeEventListener(type, stop, true);
  };
  observer.observe(article);
  for (const type of byUser) window.addEventListener(type, stop, { capture: true, passive: true });
  return stop;
}

/**
 * Read mode (MOBILE_EDITOR §4): the agent banner, the rendered note, and the notes linking to it, unless the side
 * panel beside it shows them (`panel`). Write mode: the editor with its toolbar, in place of the dock. In its pane
 * (`PaneSide`, the left without one) with that pane's mode; the note's tools are the focused pane's only. `dim`: the
 * title dimmed, in the split view's pane that isn't focused. `clickToWrite`, in the split view: a plain click on the
 * note's text starts Write mode here, the caret where it was clicked (workspace spec §3). Beside the editor's pane on
 * the same note, it is that note's live preview: the editor's text as it stands, the caret's block kept in view.
 */
export default function NoteView({
  path,
  panel = false,
  dim = false,
  clickToWrite = false,
  zen = false,
  readAloud = null,
}: {
  path: string;
  panel?: boolean;
  dim?: boolean;
  clickToWrite?: boolean;
  /** Zen mode (zen mode spec): the note's title and text alone, in a reading column; the lines and bars about it, its
   * properties, word count and backlinks left out, and no double click to write. */
  zen?: boolean;
  /** While the note is read aloud (voice spec, decision 8): `onEnd` once that is over. */
  readAloud?: { onEnd(): void } | null;
}) {
  const { t } = useTranslation();
  const note = useNote(path);
  // The note's Python lives as long as the note is open here, in any mode (python preview spec §5.1).
  useNotePython(path);
  const side = useContext(PaneSide) ?? "left";
  const focusedHere = useEditor((s) => s.focused === side);
  // The focused pane's mode is the store's `mode`, the other's its pane's; either only for the note this pane has: a pane
  // changing hands (one closed, the other in its place) would show the other note's mode for a moment.
  const mode = useEditor((s) => (s.focused === side ? (s.currentPath === path ? s.mode : "read") : s.panes[side]?.path === path ? s.panes[side]!.mode : "read"));
  const errorFor = useErrorTextFor(path);
  const noteError = errorFor(note.error);
  // Every save is a new version; the links are only asked for once they are shown again.
  const links = useLinks(path, mode === "read" ? note.data?.version : undefined);
  const save = useSaveNote(path);
  // A task's box is a write: none for a note the caller can't change (once the levels are in, as for Write mode).
  const vaults = useVaults();
  const vault = vaults.data?.find((v) => v.name === vaultOf(path));
  // A drive's file is read live from its server and only read (WebDAV drives design §6.1): its level is `read`
  // (`levelOf`), and it has no flags, no calendar and no board. Its changes go through dialogs of their own (`DriveBar`).
  const drive = isDrive(vault);
  const unnamed = useUnnamedVault(path);
  // Offline, a vault this device doesn't keep has nowhere to take a write: the note is only read there.
  const notKept = useNotKeptHere(path);
  // The level is known once the list is in, or offline before it (a reload) in a vault the copy keeps (`useLevel`).
  const level = useLevel(vaultOf(path));
  const kept = useKeptWritable(vaultOf(path));
  const known = !!vaults.data || kept !== null;
  // A read-only mark on the note (ADR 0147) keeps it as one that can't be changed, whatever the level.
  const marked = !!useFileMarks(path).sentence;
  // An external note's text is its source's (mount vaults design §3.3): read here, never written. Its bar is its source's.
  const sourceType = useSourceType(path);
  const isArticle = sourceType !== null;
  const changes = (!known || mayChange(level, path)) && !notKept && !marked && !isArticle;
  // Moving and adding properties rewrite the note's text: offered only once the level says it may be changed.
  const mayWrite = known && mayChange(level, path) && !notKept && !marked && !isArticle;
  // Where the top bar's Write is on: not while the note is renamed, nor while the server's refusal of a save holds.
  const writeOn = useEditor((s) => mayWrite && !s.renaming.includes(path) && !(s.refused?.path === path && vaults.dataUpdatedAt <= s.refused.at));
  // Files dropped on the note are an upload into its folder: none below `write`.
  const driveTakes = useDriveFolders(vault);
  const uploads = useMayChange(path, true) || driveTakes(folderOf(path));
  const createNote = useCreateNote();
  const openNote = useOpenNote();
  const location = useLocation();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dropping, setDropping] = useState(false);
  // The live preview renders the editor's text, unsaved included, once the typing pauses: a long note's render takes
  // longer than the time between two keys, and the next key would wait for it. Taken from the store outside of
  // rendering, so a key renders nothing here; and in one go, not deferred (`useDeferredValue`): each key's render of the
  // editor would break off a deferred render under way and start it again, and each new start hold up the next key.
  const [settled, setSettled] = useState<Live | null>(() => liveFor(useEditor.getState(), side, path));
  useEffect(() => {
    let shown = liveFor(useEditor.getState(), side, path);
    let next = shown;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setSettled(shown);
    const unsubscribe = useEditor.subscribe((s) => {
      const now = liveFor(s, side, path);
      if (now === next) return;
      next = now;
      clearTimeout(timer);
      const show = () => {
        shown = now;
        setSettled(now);
      };
      // Starting and ending at once: only the text as it is typed waits.
      if (!now || !shown) show();
      else timer = setTimeout(show, PREVIEW_PAUSE_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [side, path]);
  const live = settled;
  // The live preview writes nothing of the note: its text is the editor's beside it, whose next save a write from here
  // would conflict with. Known before the editor's text comes in.
  const preview = useEditor((s) => previewSide(s) === side);
  const propertiesHidden = usePropertiesHidden();
  // An article's bar (§7.3): its state asked as it opens and after a later write, and another of its languages shown for this view only.
  // The view starts in her first stored language (external notes design §4), `view`, until she chooses another.
  const offline = useOffline();
  const articleState = useArticleState(path, sourceType === "wikipedia" && !offline).data;
  const zoteroState = useZoteroState(path, sourceType === "zotero" && !offline).data;
  const [language, setLanguage] = useState<string | null>(null);
  const viewing = language ?? articleState?.view ?? null;
  // The main language is the note itself, never asked for.
  const other = viewing !== null && viewing !== articleState?.main ? viewing : null;
  const alternateText = useArticleText(path, sourceType === "wikipedia" ? other : null, note.data?.version);
  const alternate = alternateText.data?.markdown;
  // Until its text is in, the main language is what is shown, and the bar says so.
  const shownLanguage = alternate === undefined ? null : other;
  // A text that didn't come says why, and the main one stays.
  const [textError, setTextError] = useState<string | null>(null);
  const mainLanguage = articleState?.main ?? null;
  // Its version is of the main language's text: a later write of the note may have changed another language, or what the
  // bar says, so both are read again. While the version is the same, the text shown stays until the new one is in, and
  // also if that can't be read (offline).
  const seen = useRef<{ path: string; lastWriteAt: string } | null>(null);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!sourceType || !note.data) return;
    const before = seen.current;
    seen.current = { path: note.data.path, lastWriteAt: note.data.lastWriteAt };
    if (before?.path !== note.data.path || before.lastWriteAt === note.data.lastWriteAt) return;
    void queryClient.invalidateQueries({ queryKey: [`${sourceType}-state`, note.data.path] });
    void queryClient.invalidateQueries({ queryKey: ["wikipedia-text", note.data.path] });
  }, [sourceType, note.data, queryClient]);
  useEffect(() => {
    if (!alternateText.error || alternateText.data) return;
    setTextError(errorText(alternateText.error));
    setLanguage(mainLanguage);
  }, [alternateText.error, alternateText.data, mainLanguage]);
  const chooseLanguage = useCallback((chosen: string | null) => {
    setTextError(null);
    setLanguage(chosen);
  }, []);
  // The side panel's outline follows the language shown.
  useEffect(() => {
    if (alternate === undefined) return;
    useEditor.getState().setShownText({ path, text: alternate });
    return () => {
      if (useEditor.getState().shownText?.path === path) useEditor.getState().setShownText(null);
    };
  }, [path, alternate]);
  // Typing into an article says in one line that it isn't edited here.
  const [typed, setTyped] = useState(false);
  const content = live?.text ?? alternate ?? note.data?.content ?? "";
  const parts = useMemo(() => splitFrontmatter(content), [content]);
  const props = useMemo(() => (parts.frontmatter === null ? null : parseProperties(parts.frontmatter)), [parts.frontmatter]);
  const card = boardCard(path, props);
  // Where the header says it in words (a calendar line, one of the flags as the flag line reads them, a board card), the box folds away. The entry is the
  // calendar line's own query, asked once for both: from when the line is shown, or the line's mount would ask again.
  const entry = useNoteEntry(path, !!note.data && !drive).data?.entry;
  const flagged = !!props?.some((p) => p.key === "tags" && frontmatterTags(p.value).some((t) => t.toLowerCase().startsWith("flag/") && isFlag(t.slice(5).toLowerCase())));
  const foldable = !!props && props.length > 0 && (!!entry || flagged || card !== null);
  const shown = useMemo(() => maskedBody(content), [content]);
  const change = useAgentChange(path);
  const agentHighlight = useAgentHighlight(path, change, note.data?.content);
  const elsewhere = useChangedElsewhere(path, note.data);
  // What a refresh brought, tinted as the agent banner tints: for the version it brought only.
  const [refreshed, setRefreshed] = useState<(Highlight & { version: string }) | null>(null);
  // A writer's name, the user's own device (Obsidian) by its name, or the user themself (the server's kind `self`).
  const [updatedBy, setUpdatedBy] = useState<{ writer: string; at: string } | { device: string } | { self: true } | null>(null);
  // The version (`version@lastWriteAt`) whose read failed: the bar stays, says so, and offers Refresh again.
  const [refreshFailed, setRefreshFailed] = useState<string | null>(null);
  useTimeout(updatedBy !== null, 6_000, () => setUpdatedBy(null));
  const highlight = refreshed && refreshed.version === note.data?.version ? refreshed : agentHighlight;
  // The frontmatter's lines are 2 to its closing line (`parts.frontmatter` has one line fewer than that).
  const frontmatterChanged =
    !!highlight && parts.frontmatter !== null && (highlight.lines === "all" || [...highlight.lines].some((l) => l <= parts.frontmatter!.split("\n").length + 2));

  const noteTool = useEditor((s) => (focusedHere ? s.noteTool : null));
  const find = useEditor((s) => (focusedHere ? s.find : idleFind));
  const headings = useMemo(() => (noteTool === "outline" ? outline(parts.body) : []), [noteTool, parts.body]);
  // Typing stays quick in a long note: the marks follow the query when React has time.
  const query = useDeferredValue(find.query);
  const finding = noteTool === "find" && query !== "" ? { query, current: find.index } : null;

  // A search result names a section: scroll to the last heading at or above its first line, once the note is shown.
  const scrollTarget = useEditor((s) => s.scrollTarget);
  const article = useRef<HTMLElement>(null);
  // The block clicked last in Read mode, where reading aloud starts.
  const clickedLine = useRef<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const keepScroll = useRef<number | null>(null);
  const refreshing = useRef(false);

  /** Takes the version written elsewhere: the reader stays where they were, and what changed is tinted. The notes it
   * embeds are read again too: their text is part of what the reader sees, and may have changed as well. */
  const refresh = useCallback(
    async (newer: NoteVersion, auto: boolean) => {
      if (refreshing.current || !note.data) return;
      refreshing.current = true;
      const writer = shownWriter(newer.lastWriter, newer.lastWriterKind);
      const device = newer.lastWriterKind === "device";
      const self = newer.lastWriterKind === "self";
      const before = note.data.content;
      const top = scroller.current?.scrollTop ?? 0;
      for (const embedded of new Set(links.data?.filter((l) => l.raw.startsWith("!") && l.kind === "note" && l.path && l.path !== path).map((l) => l.path!))) {
        void queryClient.invalidateQueries({ queryKey: ["note", embedded], exact: true });
      }
      const fresh = await note.refetch();
      refreshing.current = false;
      // A failed read keeps the version shown; it is not tinted as if it were the new one.
      if (fresh.isError || !fresh.data) return setRefreshFailed(versionKey(newer));
      setRefreshFailed(null);
      if (fresh.data.version === note.data.version) return;
      keepScroll.current = top;
      // The tint names who wrote, as the bar does: the user's own device is "you", not the key's name.
      setRefreshed({ lines: changedLines(before, fresh.data.content), writer: device ? `you, in Obsidian (${deviceOf(writer)})` : writer, version: fresh.data.version });
      setUpdatedBy(auto ? (device ? { device: deviceOf(writer) } : self ? { self: true } : { writer, at: newer.lastWriteAt }) : null);
    },
    [note, links.data, path, queryClient],
  );
  // A reload into a new release (update/apply.ts) asks where the reader is, and finds them there again afterwards:
  // the mode, and how far down the note (Read mode's page, or Write mode's source). Once, when the note is shown.
  // For the editor once, when it next mounts: back in Write mode later, it starts at the top as usual.
  // As the panes swap, the place this note had on the other side (`carriedTo`): the editor's where it writes, else the page's.
  const [carried] = useState(() => carriedTo(side, path));
  const editorScroll = useRef<number | undefined>(mode === "write" ? carried : undefined);
  const takeEditorScroll = useCallback(() => {
    const top = editorScroll.current;
    editorScroll.current = undefined;
    return top;
  }, []);
  useEffect(() => {
    registerScrollTop(() => (useEditor.getState().mode === "write" ? sourceScroller() : scroller.current)?.scrollTop ?? 0);
    return () => registerScrollTop(null);
  }, []);
  const restored = useRef(false);
  const opened = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (restored.current || !note.data) return;
    restored.current = true;
    const restore = takeRestore();
    if (!restore) return;
    // A reload finds the reader where they were, not at the block or line the note was opened at.
    opened.current = location.key;
    if (restore.mode === "write" && useEditor.getState().focused === side) {
      editorScroll.current = restore.scrollTop;
      useEditor.getState().setMode("write");
    } else if (scroller.current) {
      scroller.current.scrollTop = restore.scrollTop;
    }
  }, [note.data]);

  // Once, as the note is first shown here.
  const took = useRef(false);
  useLayoutEffect(() => {
    if (took.current || carried === undefined || !note.data) return;
    took.current = true;
    dropCarried(side);
    if (mode !== "write" && scroller.current) scroller.current.scrollTop = carried;
  }, [note.data, carried, side, mode]);

  useLayoutEffect(() => {
    if (keepScroll.current === null || !scroller.current) return;
    scroller.current.scrollTop = keepScroll.current;
    keepScroll.current = null;
  }, [note.data?.content]);

  // A note opened in Read mode puts the screen reader at its title, unless something holds the focus already (the
  // drawer's opener, a tree row): Write mode has its editor, which takes the focus itself. Only in the focused pane: the
  // focus in a pane focuses it, and the other pane's note changing (its save held a navigation) mustn't.
  const titled = useRef<string | null>(null);
  const fileTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (mode !== "read" || !note.data || titled.current === path) return;
    titled.current = path;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (useEditor.getState().focused !== side) return;
    // The note's own H1 carries `data-line`; an embedded note's H1 doesn't.
    (fileTitle.current ?? article.current?.querySelector<HTMLElement>("h1[data-line]"))?.focus({ preventScroll: true });
  }, [mode, path, note.data, side]);

  // With "Refresh Read mode automatically" on, Read mode takes a version written elsewhere by itself. Write mode never does.
  const autoRefresh = mode === "read" && storedAutoRefresh();
  // Others with the vault see who is editing it (collab design §9.2).
  useEditingPresence(path, mode === "write" && !!note.data);
  const newer = elsewhere.change;
  // Each new version is taken once: a read that fails is not repeated on every render, only for the next version.
  const tried = useRef(new Set<string>());
  useEffect(() => {
    if (!autoRefresh || !newer || tried.current.has(versionKey(newer))) return;
    tried.current.add(versionKey(newer));
    void refresh(newer, true);
  }, [autoRefresh, newer, refresh]);

  // Opened at a block (a `[[Plan#^id]]` link), a heading (`[[Plan#Goals]]`) or a line (an unlinked mention): the block holding it comes into view
  // and lights up briefly. Once per navigation, when the note is shown.
  const flash = useRef<{ target: HTMLElement; timer: ReturnType<typeof setTimeout>; stop: () => void } | null>(null);
  const unflash = useCallback(() => {
    if (!flash.current) return;
    clearTimeout(flash.current.timer);
    flash.current.stop();
    flash.current.target.classList.remove("k-flash");
    flash.current = null;
  }, []);
  useEffect(() => unflash, [unflash]);
  useEffect(() => {
    if (mode !== "read" || !note.data || !article.current || opened.current === location.key) return;
    opened.current = location.key;
    // Where the note opens is the opened pane's, the focused one: the other pane keeps its place.
    if (!focusedHere) return;
    setNotice((n) => (n?.kind === "block" || n?.kind === "heading" ? null : n));
    // A `NoteAt`; any other state (or none) opens the note as usual.
    const at = location.state as { block?: unknown; heading?: unknown; line?: unknown } | null;
    let line = typeof at?.line === "number" ? at.line : undefined;
    if (typeof at?.block === "string") {
      // On the stored text, as the Core finds it: a block a comment hides leads to the one shown above it.
      const found = findBlock(note.data.content, at.block);
      if (!found) {
        setNotice({ kind: "block", id: at.block });
        return;
      }
      line = found.start;
    }
    if (typeof at?.heading === "string") {
      // The section address as cat reads it, but where cat calls two matches ambiguous, the first opens.
      const found = headingLine(parts.body, at.heading);
      if (found === null) {
        setNotice({ kind: "heading", address: at.heading });
        return;
      }
      line = found;
    }
    if (line === undefined) return;
    // The greatest line, not the last in the page: footnotes render at the end but keep their lines. On equal lines
    // the first, the outermost: a quote over its first paragraph.
    let target: HTMLElement | undefined;
    for (const e of article.current.querySelectorAll<HTMLElement>("[data-line]")) {
      const n = Number(e.dataset.line);
      if (n <= line && (!target || n > Number(target.dataset.line)) && !e.closest(".k-embed")) target = e;
    }
    if (!target) return;
    target.closest("details")?.setAttribute("open", "");
    target.scrollIntoView({ block: "center" });
    unflash();
    target.classList.add("k-flash");
    flash.current = { target, timer: setTimeout(unflash, FLASH_MS), stop: keepCentred(article.current, target) };
  }, [mode, note.data, parts.body, location.key, location.state, unflash, focusedHere]);

  // Find in the note: the note says how many matches it marked, and the current one comes into view.
  useEffect(() => {
    if (noteTool !== "find" || mode !== "read" || !article.current) return;
    const count = article.current.querySelectorAll<HTMLElement>("mark[data-find]").length;
    const { find } = useEditor.getState();
    // Fewer matches than before (an edit, a longer query): the current one is the last that is left.
    if (count !== find.count || (count > 0 && find.index >= count)) useEditor.getState().setFind({ count, index: Math.min(find.index, Math.max(0, count - 1)) });
    const current = article.current.querySelector<HTMLElement>("mark[data-current]");
    // A match in a folded callout is shown by unfolding it.
    current?.closest("details")?.setAttribute("open", "");
    current?.scrollIntoView({ block: "center" });
  }, [noteTool, mode, finding?.query, finding?.current, note.data?.content]);

  // Beside the side panel, where the reader is, as they scroll (`readingLine`).
  const jumped = useRef<{ line: number; scrollTop: number } | null>(null);
  const readAt = useCallback(() => {
    if (!scroller.current || !article.current) return;
    const { top, bottom } = scroller.current.getBoundingClientRect();
    const { scrollTop, scrollHeight, clientHeight } = scroller.current;
    const headings = [...article.current.querySelectorAll<HTMLElement>(headingLines)].map((h) => ({ line: Number(h.dataset.line), top: h.getBoundingClientRect().top }));
    const atEnd = scrollHeight > clientHeight + 1 && scrollTop + clientHeight >= scrollHeight - 1;
    const line = readingLine(headings, { top: top + 1, bottom, scrollTop, atEnd }, jumped.current);
    if (jumped.current && line !== jumped.current.line) jumped.current = null;
    const { reading, setReading } = useEditor.getState();
    if (reading?.path !== path || reading.line !== line) setReading({ path, line });
  }, [path]);
  useEffect(() => {
    if (!panel || mode !== "read" || !note.data) return;
    readAt();
    // The text moves without a scroll too: late images, diagrams and maths, a resized window, the tree folding away.
    if (!article.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(readAt);
    observer.observe(article.current);
    return () => observer.disconnect();
  }, [panel, mode, note.data, readAt]);
  // A heading chosen in the side panel's outline comes into view.
  useEffect(() => {
    if (!scrollTarget || scrollTarget.path !== path || mode !== "read" || !note.data || !article.current) return;
    const headings = [...article.current.querySelectorAll<HTMLElement>(headingLines)].filter((h) => Number(h.dataset.line) <= scrollTarget.line);
    const heading = headings.at(-1);
    heading?.scrollIntoView({ block: "start" });
    useEditor.getState().setScrollTarget(null);
    // The heading jumped to is where the reader is, also where it stopped short of the top near the end of the note.
    if (heading && scroller.current) {
      jumped.current = { line: Number(heading.dataset.line), scrollTop: scroller.current.scrollTop };
      readAt();
    }
  }, [scrollTarget, path, mode, note.data, readAt]);
  // The outline is the panel's once it shows (a window widened past 1280 px): the sheet goes, and stays gone.
  useEffect(() => {
    if (panel && useEditor.getState().noteTool === "outline") useEditor.getState().setNoteTool(null);
  }, [panel]);
  useEffect(
    () => () => {
      jumped.current = null;
      if (useEditor.getState().reading?.path === path) useEditor.getState().setReading(null);
    },
    [path],
  );

  // The live preview follows the caret: the block at or above its line comes into view where it is out of it. Only as
  // the text or the caret moves, so a scroll by hand stays until the next keystroke.
  useEffect(() => {
    if (!live || !scroller.current || !article.current) return;
    let target: HTMLElement | undefined;
    for (const e of article.current.querySelectorAll<HTMLElement>("[data-line]")) {
      const n = Number(e.dataset.line);
      if (n <= live.caretLine && (!target || n > Number(target.dataset.line)) && !e.closest(".k-embed")) target = e;
    }
    if (!target) return;
    const box = scroller.current.getBoundingClientRect();
    const at = target.getBoundingClientRect();
    if (at.top >= box.top && at.top < box.bottom - 48) return;
    scroller.current.scrollTop += at.top - box.top - box.height / 3;
  }, [live]);

  // Write follows the click: a plain one (no move between down and up, nothing selected) on the note's text, not on
  // what has a click of its own; a drag selects, as in Read mode, and starts nothing. Nor does a double or triple click,
  // which selects a word or a paragraph to copy: the click waits for a second one, and a press or a selection
  // meanwhile calls it off.
  const down = useRef<{ x: number; y: number } | null>(null);
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(waiting.current), []);
  const editorDirect = useRef<boolean | null>(null);
  const pressed = (e: MouseEvent) => {
    clearTimeout(waiting.current);
    down.current = { x: e.clientX, y: e.clientY };
  };
  const writeHere = (e: MouseEvent) => {
    const from = down.current;
    down.current = null;
    if (!clickToWrite || !writeOn || !note.data || !article.current || !from || e.button !== 0 || e.detail > 1 || e.defaultPrevented) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4) return;
    if (window.getSelection()?.isCollapsed === false || (e.target instanceof Element && e.target.closest(OWN_CLICK))) return;
    // Mapped now, on the text clicked: the preview may show newer text by the time the wait is over.
    const offset = clickToSource(content, article.current, e.clientX, e.clientY);
    if (offset === null) return;
    const y = e.clientY;
    waiting.current = setTimeout(() => {
      // The pointer down focused this pane; one in the other pane meanwhile (its note bar, say) keeps the focus there.
      if (window.getSelection()?.isCollapsed === false || useEditor.getState().focused !== side) return;
      void useEditor.getState().writeHere({ path, offset, y });
    }, DOUBLE_CLICK_MS);
  };

  // Write at the point double-clicked (Chris, 2026-11-29), in any pane; a single click does it only where `clickToWrite`
  // says so. It waits a double click's time for a third click, which selects the paragraph to copy and starts nothing.
  const writeAtDouble = (e: MouseEvent) => {
    clearTimeout(waiting.current);
    if (!writeOn || !note.data || !article.current || e.button !== 0 || (e.target instanceof Element && e.target.closest(OWN_CLICK))) return;
    const offset = clickToSource(content, article.current, e.clientX, e.clientY);
    if (offset === null) return;
    const y = e.clientY;
    waiting.current = setTimeout(() => {
      if (useEditor.getState().focused !== side) return;
      window.getSelection()?.removeAllRanges();
      void useEditor.getState().writeHere({ path, offset, y });
    }, DOUBLE_CLICK_MS);
  };

  // Read mode's copy and edit buttons (read view actions spec): the note's link for Copy link, as the file's menu writes it;
  // Edit opens the block's editor in Write mode, where the note may be written there.
  // The tree as the shell has it, read at the press: watching it here would ask for it again with each note opened.
  const noteLink = useCallback(() => {
    const tree = queryClient.getQueryData<TreeView>(treeQuery(vaultOf(path)).queryKey);
    return wikiLinkText(path, tree && noteNames(tree.root));
  }, [queryClient, path]);
  const editAt = useCallback((offset: number, y: number) => void useEditor.getState().writeHere({ path, offset, y, block: true }), [path]);
  const readActions = useMemo<ReadActions>(
    () => ({ content, noteLink, onEdit: writeOn && !preview ? editAt : undefined }),
    [content, noteLink, writeOn, preview, editAt],
  );

  // A click on a formula of the note shown: its menu, Copy LaTeX and Edit, at the click.
  const [formula, setFormula] = useState<{ latex: string; offset: number | null; at: MenuPoint; element: Element } | null>(null);
  const formulaClick = (e: MouseEvent) => {
    if (mode !== "read" || e.button !== 0 || !(e.target instanceof Element) || !article.current) return;
    const clicked = e.target.closest<HTMLElement>("[data-line]");
    if (clicked && !clicked.closest(".k-embed")) clickedLine.current = Number(clicked.dataset.line);
    const katex = e.target.closest(".katex");
    const block = katex?.closest<HTMLElement>("[data-line]");
    if (!katex || !block || katex.closest(".k-embed") || !article.current.contains(block)) return;
    const latex = katex.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? null;
    if (latex === null) return;
    e.preventDefault();
    const same = [...block.querySelectorAll(".katex")].filter((k) => k.querySelector('annotation[encoding="application/x-tex"]')?.textContent === latex);
    const offset = formulaOffset(content, Number(block.dataset.line), Number(block.dataset.lineEnd ?? block.dataset.line), latex, same.indexOf(katex));
    setFormula({ latex, offset, at: { left: e.clientX, top: e.clientY }, element: katex });
  };
  // The menu has closed by then: the formula itself is outlined for a moment, as a copy button shows its check.
  const copyLatex = async (latex: string, element: Element) => {
    try {
      await navigator.clipboard.writeText(latex);
    } catch {
      return;
    }
    element.classList.add(...COPIED);
    setTimeout(() => element.classList.remove(...COPIED), 1_500);
  };

  // Ctrl+E (Cmd+E) in Read mode: Write, the caret at the first block in view and that block where it was on screen.
  // The editor's own Ctrl+E goes back. The focused pane's only; not with a dialog open. Ctrl+H (⌥⌘F) the same, with
  // find and replace open from there; Ctrl+F stays the browser's, which finds the rendered text well.
  useEffect(() => {
    if (mode !== "read" || !focusedHere || !writeOn || !note.data) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || topDialog()) return;
      const replace = isReplaceKey(e);
      if (!replace && (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !isKey(e, "E", "KeyE"))) return;
      e.preventDefault();
      const box = scroller.current?.getBoundingClientRect();
      const first = box && [...(article.current?.querySelectorAll<HTMLElement>("[data-line]") ?? [])].find((b) => !b.closest(".k-embed") && b.getBoundingClientRect().bottom > box.top);
      if (!first) return void (replace ? useEditor.getState().writeHere({ path, offset: 0, y: box?.top ?? 0, replace }) : startWrite());
      const offset = lineStart(content, Number(first.dataset.line));
      void useEditor.getState().writeHere({ path, offset, y: Math.max(first.getBoundingClientRect().top, box.top), replace });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mode, focusedHere, writeOn, note.data, content, path]);

  // A key that would type, in Read mode on an article and not in a field: the hint, with Write about this (§7.3).
  useEffect(() => {
    if (!isArticle || zen || mode !== "read" || !focusedHere) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // A space scrolls the page, as anywhere in Read mode.
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || [...e.key].length !== 1 || !e.key.trim() || topDialog()) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]")) return;
      setTyped(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isArticle, zen, mode, focusedHere]);

  // Back in Read mode from Write: the caret's line's block at the height the caret was, found by the source line.
  useLayoutEffect(() => {
    const from = useEditor.getState().readFrom;
    if (mode !== "read" || !from || from.path !== path || from.side !== side || !scroller.current || !article.current) return;
    useEditor.getState().setReadFrom(null);
    if (Date.now() - from.at > 3000) return;
    let target: HTMLElement | undefined;
    for (const e of article.current.querySelectorAll<HTMLElement>("[data-line]")) {
      const n = Number(e.dataset.line);
      if (n <= from.line && (!target || n > Number(target.dataset.line)) && !e.closest(".k-embed")) target = e;
    }
    if (target) scroller.current.scrollTop += target.getBoundingClientRect().top - from.y;
  }, [mode, note.data]);

  const jump = (line: number) => {
    // A heading inside a folded section comes into view with its sections opened (W7).
    flushSync(() => unfoldAround(path, parts.body, line));
    useEditor.getState().setNoteTool(null);
    [...(article.current?.querySelectorAll<HTMLElement>(headingLines) ?? [])].find((h) => Number(h.dataset.line) === line)?.scrollIntoView({ block: "start" });
  };

  useEffect(() => {
    void loadEditor().catch(() => {});
  }, []);

  // A tap in Read mode that rewrites one line, a task's tick or a comment's Resolve: one save on the version shown.
  const tapLine = useCallback(
    (rewriteLine: (source: string, line: number) => string | null, line: number) => {
      if (!note.data) return;
      const content = rewriteLine(note.data.content, line);
      if (content === null) return;
      setNotice(null);
      save.mutate(
        { content, version: note.data.version },
        {
          // On a conflict the cache already holds the newer version; the tap is not repeated on top of it.
          onSuccess: (result) => setNotice("conflict" in result ? { kind: "conflict" } : null),
          onError: (err) => setNotice({ kind: "error", text: errorFor(err) }),
        },
      );
    },
    [note.data, save, errorFor],
  );
  const toggleTask = useCallback((line: number) => tapLine(taskToggle, line), [tapLine]);
  const resolveComment = useCallback((line: number) => tapLine(commentToggle, line), [tapLine]);

  /**
   * Rewrites the note's properties (spec §2.2): once the editor has settled, `change` makes the new text of the latest
   * version, which goes as one save on that version; every view of the note is asked again after it, as a `when:`
   * moved or added changes the calendar's. Gives `written`, or what stopped it with the version it speaks of: on a
   * conflict the cache already holds the newer one, and nothing is written on top of it.
   */
  const saveAsync = save.mutateAsync;
  const rewrite = useCallback(
    async <R,>(change: (content: string) => { content: string } | { refused: R }): Promise<Rewritten<R>> => {
      const before = queryClient.getQueryData<typeof note.data>(["note", path]);
      if (!(await editorSettled(path))) return { text: UNSAVED, version: before?.version ?? "" };
      // The text as it is now, not as the tap saw it; none left, it went or changed under the tap.
      const latest = queryClient.getQueryData<typeof note.data>(["note", path]);
      if (!latest) return { text: t("note.propertyHint.changedElsewhere"), version: "" };
      const changed = change(latest.content);
      if ("refused" in changed) return { refused: changed.refused, version: latest.version };
      try {
        const result = await saveAsync({ content: changed.content, version: latest.version });
        if ("conflict" in result) return { text: t("note.propertyHint.changedElsewhere"), version: result.conflict.version };
        void afterEntryWrite(queryClient, vaultOf(path), path);
        return { written: true };
      } catch (err) {
        return { text: errorFor(err), version: latest.version };
      }
    },
    [path, queryClient, saveAsync, errorFor, t],
  );

  // Blocks below the title that look like frontmatter, and what the last tap on Move to properties came to: for the
  // block at that line, in the version it speaks of.
  const blocks = useMemo(() => findPropertyBlocks(content), [content]);
  const [moveSaid, setMoveSaid] = useState<{ start: number; version: string; said: MoveSaid } | null>(null);
  const moveBlock = useCallback(
    async (block: PropertyBlock) => {
      setMoveSaid(null);
      const done = await rewrite((content) => {
        const moved = moveToProperties(content, block);
        // Either the properties there can't be read, or they can and the keys wouldn't read back once moved.
        return "refused" in moved ? { refused: { ...moved, frontmatter: frontmatterUnreadable(content) } } : moved;
      });
      if ("written" in done) return;
      const said: MoveSaid | null =
        "text" in done
          ? { text: done.text }
          : done.refused.refused === "exists"
            ? { exists: done.refused.key }
            : done.refused.refused === "unreadable"
              ? done.refused.frontmatter
                ? { unreadable: true }
                : { unwritable: true }
              : null;
      // Gone: the note changed under the tap, and the hints follow it as it is now.
      if (said) setMoveSaid({ start: block.start, version: done.version, said });
    },
    [rewrite],
  );
  const notRelated = useNotRelated();
  const suggestAgain = useCallback((entry: string) => notRelated.mutate({ path, other: notRelatedPath(vaultOf(path), entry), undo: true }), [notRelated, path]);
  const addProp = useCallback(
    async (name: string, value: string): Promise<AddSaid | null> => {
      const done = await rewrite((content): { content: string } | { refused: AddRefusal } => {
        const added = addProperty(content, name, value);
        if (!("refused" in added) || added.refused !== "unreadable") return added;
        // Either the properties there can't be read, or they can and the value wouldn't read back.
        return { refused: frontmatterUnreadable(content) ? "frontmatter" : "value" };
      });
      return "written" in done ? null : "text" in done ? { text: done.text } : { refused: done.refused };
    },
    [rewrite],
  );
  // The comment dialog on a selection (teamwork design §1.2): the text it opened on, the selection, and where the
  // comment goes. It is written on that text only; a note changed meanwhile isn't written over, and the dialog says so.
  const [commenting, setCommenting] = useState<{ excerpt: string; end: number; content: string } | null>(null);
  const addComment = useCallback(
    async (text: string): Promise<string | null> => {
      if (!commenting) return null;
      const { excerpt, end, content: opened } = commenting;
      const done = await rewrite((content): { content: string } | { refused: string } =>
        content === opened ? { content: insertComment(content, end, commentTitle(excerpt), text) } : { refused: t("note.comment.changed") },
      );
      return "written" in done ? null : "text" in done ? done.text : done.refused;
    },
    [rewrite, commenting, t],
  );
  // The "Edit query" dialog on a base block (queries spec 5.5, C6): it saves the note it opened on, as one save on its
  // version; a note changed meanwhile isn't written over, and the dialog says so.
  const [editingQuery, setEditingQuery] = useState<{ index: number; content: string } | null>(null);
  // The property an embedded query asks for, when its "Add" opened the dialog (5.3, E3).
  const [addingName, setAddingName] = useState("");
  // Edit query… from the note's bar (G1): the dialog on the note's first base block.
  useEffect(() => {
    if (noteTool !== "editQuery") return;
    useEditor.getState().setNoteTool(null);
    if (note.data && writeOn && !preview) setEditingQuery({ index: 0, content });
  }, [noteTool]); // eslint-disable-line react-hooks/exhaustive-deps
  // A query note's `type` and `params` are read in its bar's indicator instead (G1).
  const isQuery = useMemo(() => readQuery(path, content).isQuery, [path, content]);
  const saveQuery = useCallback(
    async (next: string): Promise<string | null> => {
      const opened = editingQuery?.content;
      const done = await rewrite((content): { content: string } | { refused: string } =>
        content === opened ? { content: next } : { refused: t("note.view.queryChanged") },
      );
      return "written" in done ? null : "text" in done ? done.text : done.refused;
    },
    [rewrite, editingQuery, t],
  );
  // A query view's chart, saved from its block (ADR 0063): only the view's `chart` key changes, on the note as it is now.
  const saveChart = useCallback(
    async (block: number, view: number, chart: ChartSettings | null): Promise<string | null> => {
      const done = await rewrite((content): { content: string } | { refused: string } => {
        try {
          return { content: editBaseBlock(content, block, (yaml) => withViewChart(yaml, view, chart)) };
        } catch (e) {
          if (e instanceof BaseYamlError) return { refused: t("note.view.queryYaml") };
          throw e;
        }
      });
      return "written" in done ? null : "text" in done ? done.text : done.refused;
    },
    [rewrite, t],
  );
  // A value that doesn't fit its type, written as what it already means (spec 5.8, T4): only that node changes.
  const fixValue = useCallback(
    async (key: string, value: string | number | boolean): Promise<string | null> => {
      const done = await rewrite((content): { content: string } | { refused: string } => {
        try {
          return { content: editFrontmatter(content, (yaml) => setIn(yaml, [key], value)) };
        } catch (e) {
          if (e instanceof BaseYamlError) return { refused: t("note.view.propertiesYaml") };
          throw e;
        }
      });
      return "written" in done ? null : "text" in done ? done.text : done.refused;
    },
    [rewrite, t],
  );
  const ruleNotice = useCallback(
    (line: number) => {
      const block = blocks.find((b) => b.start === line - 1);
      if (!block) return null;
      const said = moveSaid && moveSaid.start === block.start && moveSaid.version === note.data?.version ? moveSaid.said : null;
      return <PropertyHint path={path} onMove={mayWrite && !preview ? () => void moveBlock(block) : undefined} onWrite={writeOn ? startWrite : undefined} said={said} />;
    },
    [blocks, moveSaid, note.data?.version, path, mayWrite, preview, writeOn, moveBlock],
  );

  const createMissing = useCallback(
    (target: string) => {
      const created = createdPath(path, target);
      createNote.mutate(created, {
        // In the pane the link is in, as a link opens.
        onSuccess: () => openNote(created, { side, mode: "write" }),
        onError: (err) => setNotice({ kind: "error", text: errorFor(err) }),
      });
    },
    [path, createNote, openNote, side, errorFor],
  );

  // Rendered directly once loaded, but as it was mounted until Write mode ends: the editor loading meanwhile would
  // otherwise swap the lazy one for it, a new editor, losing its caret and what it holds unsaved.
  if (mode !== "write") editorDirect.current = null;
  else editorDirect.current ??= !!LoadedEditor;
  const Direct = editorDirect.current ? LoadedEditor : null;

  if (mode === "write") {
    if (note.data) {
      return (
        <>
          {/* Keyed, so ✓ in Write mode (which ends it) keeps the same line, and its toast, in Read mode. */}
          <FlagLine key="flag-line" path={path} version={note.data.version} />
          <EntryLine key="entry-line" path={path} version={note.data.version} />
          <PresenceLine path={path} />
          <LoadBoundary fallback={<EditorLoadFailed />}>
            {Direct ? (
              <Direct path={path} note={note.data} elsewhere={elsewhere} takeScrollTop={takeEditorScroll} />
            ) : (
              <Suspense fallback={<div className="flex-1" />}>
                <LazyEditor path={path} note={note.data} elsewhere={elsewhere} takeScrollTop={takeEditorScroll} />
              </Suspense>
            )}
          </LoadBoundary>
        </>
      );
    }
    return <div className="flex-1 px-[1.375rem] pt-[1.375rem]">{note.isError && <p className="text-text-body">{noteError}</p>}</div>;
  }

  // Files dropped on the note go into its folder, by way of the upload sheet (which asks before sending).
  const dropTarget = {
    onDragOver: (e: DragEvent) => {
      if (!uploads || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDropping(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
    },
    onDrop: (e: DragEvent) => {
      if (!uploads || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDropping(false);
      void collectFromDrop(e.dataTransfer.items).then((picked) => useEditor.getState().openUpload(folderOf(path), picked));
    },
  };

  // The agent banner and the bar about a write elsewhere can mean the same write: then the banner alone says it.
  const sameWrite = (w: { version: string; lastWriteAt: string } | null | undefined) =>
    !!change && !!w && w.version === change.version && Date.parse(w.lastWriteAt) === Date.parse(change.lastWriteAt);
  const offerRefresh = !!newer && (!autoRefresh || refreshFailed === versionKey(newer));
  const refreshButton = newer && <BarButton onClick={() => void refresh(newer, false)}>{t("note.view.refresh")}</BarButton>;
  const failedText = newer && refreshFailed === versionKey(newer) && <span className="block text-text">{t("note.view.refreshFailed")}</span>;
  const bannerHasIt = sameWrite(newer);

  // The board's own note is mostly its frontmatter (and, below `maintain`, refused for writing): the board is what is wanted.
  const boardOfNote = path === `/${vaultOf(path)}/Board/Board.md` ? vaultOf(path) : null;
  const cameFrom = cameFromOf(location.state, path);

  return (
    <>
      {boardOfNote && !zen && (
        <nav aria-label={t("note.view.board")} className="flex min-h-11 flex-none items-center border-b border-line bg-surface px-4 text-sm">
          <Link to={boardUrl(boardOfNote)} className="font-medium text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
            {t("note.view.openBoard")}
          </Link>
        </nav>
      )}
      {/* Zen mode leaves out the lines and bars about the note (zen mode spec). */}
      {cameFrom && !zen && <BackLink from={cameFrom} />}
      {note.data && !zen && !drive && <FlagLine key="flag-line" path={path} version={note.data.version} />}
      {note.data && !zen && !drive && <EntryLine key="entry-line" path={path} version={note.data.version} />}
      {note.data && card && !zen && !drive && <BoardLine column={card.column} since={card.since} />}
      {/* Once the vault list says whose vault it is: the owner's bar and a member's differ. */}
      {vault && !zen && !drive && <PublicationBar path={path} owner={vault.owner == null} lastWriteAt={note.data?.lastWriteAt} />}
      {drive && note.data && !zen && <DriveBar vault={vault!} path={path} marked={marked} readAt={note.dataUpdatedAt} />}
      {sourceType === "wikipedia" && !zen && <ArticleBar path={path} state={articleState} chosen={viewing} shown={shownLanguage} onLanguage={chooseLanguage} textError={textError} hint={typed} />}
      {sourceType === "zotero" && !zen && <ZoteroBar path={path} state={zoteroState} address={props?.find((p) => p.key === "zotero")?.value} hint={typed} />}
      {!zen && (
        <AgentBanner change={change} actions={bannerHasIt && offerRefresh ? refreshButton : null}>
          {bannerHasIt && failedText}
        </AgentBanner>
      )}
      {zen ? null : elsewhere.gone ? (
        <ElsewhereBar>
          <GoneText movedTo={elsewhere.movedTo} />
        </ElsewhereBar>
      ) : offerRefresh && !bannerHasIt ? (
        <ElsewhereBar actions={refreshButton}>
          <ChangeText change={newer!} />
          {failedText}
        </ElsewhereBar>
      ) : (
        // Taken automatically: the banner already names the agent whose write it was.
        updatedBy &&
        !(note.data && sameWrite(note.data)) && (
          <p role="status" aria-label={t("note.view.updated")} className="flex min-h-11 flex-none items-center border-b border-line bg-surface px-4 text-[0.8125rem] text-muted">
            {"writer" in updatedBy
              ? t("note.view.updatedBy", { writer: updatedBy.writer, when: ago(updatedBy.at) })
              : "device" in updatedBy
                ? t("note.view.updatedDevice", { device: updatedBy.device })
                : t("note.view.updatedSelf")}
          </p>
        )
      )}
      <div
        ref={scroller}
        data-note-scroller
        {...dropTarget}
        onScroll={panel ? readAt : undefined}
        onMouseDown={mode === "read" ? pressed : undefined}
        onClick={clickToWrite ? writeHere : undefined}
        onDoubleClick={mode === "read" && !zen ? writeAtDouble : undefined}
        tabIndex={zen ? -1 : undefined}
        // In zen mode, a reading column of 42 rem in the middle: padding, so the whole width still scrolls it.
        className={`min-h-0 flex-1 overflow-y-auto pt-[1.375rem] pb-7 ${zen ? "px-[max(1.375rem,calc((100%-42rem)/2))] outline-none sm:pt-24" : "px-[1.375rem]"} ${dropping ? "outline-2 -outline-offset-4 outline-dashed outline-accent" : ""}`}>
        {/* A note with its own H1 would show two titles; the page keeps exactly one. */}
        {/* Nor one made from the path of a missing note whose vault the list doesn't name (a hidden one's bookmark). */}
        {!(note.data && startsWithH1(parts.body)) && !(unnamed && isNotFound(note.error)) && <h1 ref={fileTitle} tabIndex={-1} className={`text-[calc(var(--reader-size)*1.75)] leading-tight font-bold focus:outline-none ${dim ? "text-dim" : "text-text"}`}>{titleOf(path)}</h1>}
        {notice && (
          <p
            role={notice.kind === "error" ? "alert" : "status"}
            className="mt-3 rounded print:hidden-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text"
          >
            {notice.kind === "conflict"
              ? t("note.view.conflict")
              : notice.kind === "block"
                ? t("note.view.noBlockHere", { id: notice.id })
                : notice.kind === "heading"
                  ? t("note.view.noHeadingHere", { address: notice.address })
                  : notice.text}
          </p>
        )}
        {/* A read again that failed leaves the note it has: the error only where there is none (F-16). */}
        {note.isError && !note.data && (drive && driveUnreachable(note.error) ? <DriveReadFailed error={note.error} onRetry={() => void note.refetch()} retrying={note.isFetching} /> : <p className="mt-4 text-text-body">{noteError}</p>)}
        {note.data && (
          <article ref={article} onClick={formulaClick} className="mt-4">
            {/* Not in a Word document: only its title is (ADR 0142). */}
            {parts.frontmatter !== null && !zen && (
              <div data-word-skip>
              <Properties
                yaml={parts.frontmatter}
                changed={frontmatterChanged ? highlight!.writer : null}
                foldable={foldable}
                onAdd={mayWrite && !preview ? () => useEditor.getState().setNoteTool("addProperty") : undefined}
                onSuggestAgain={mayWrite && !preview && !notRelated.isPending ? suggestAgain : undefined}
                vault={vaultOf(path)}
                onFix={mayWrite && !preview ? fixValue : undefined}
                hide={isQuery ? QUERY_KEYS : undefined}
                hidden={propertiesHidden && mode === "read" && !preview}
              />
              </div>
            )}
            {isExcalidraw(path) && <ExcalidrawCard />}
            {/* Its base blocks and embedded queries, one form driving them (queries spec 5.2, 5.3); the left pane's
                arguments are the address's. */}
            <RenderBoundary
              retry={content}
              onError={() => noteFailed(useSession.getState().user?.id ?? null, path)}
              fallback={
                <div role="note" className="my-3 flex flex-col items-start gap-2.5 rounded-[10px] border border-line bg-surface px-3.5 py-3 text-[0.875rem] text-muted">
                  <p>{t("note.view.renderFailed")}</p>
                  {writeOn && !preview && (
                    <button type="button" onClick={() => void useEditor.getState().setMode("write")} className={secondaryButtonClass}>
                      {t("note.view.openInWrite")}
                    </button>
                  )}
                </div>
              }
            >
            <NoteQuery
              path={path}
              content={content}
              body={shown.body}
              inUrl={side === "left"}
              onWriteAt={writeOn && !preview ? (offset) => void useEditor.getState().writeHere({ path, offset, y: (scroller.current?.getBoundingClientRect().top ?? 0) + 120 }) : undefined}
              onEditQuery={writeOn && !preview ? (index) => setEditingQuery({ index, content }) : undefined}
              onSaveChart={writeOn && !preview ? saveChart : undefined}
              onJump={writeOn && !preview ? (name) => void useEditor.getState().writeHere({ path, offset: propertyOffset(content, name), y: (scroller.current?.getBoundingClientRect().top ?? 0) + 120 }) : undefined}
              onAdd={mayWrite && !preview ? (name) => (setAddingName(name), useEditor.getState().setNoteTool("addProperty")) : undefined}
            >
              <ReadActionsContext.Provider value={readActions}>
              <MarkdownView
                source={shown.body}
                mask={shown.mask}
                // Another language's text has links of its own, which the note's don't describe: shown as text.
                links={alternate === undefined ? links.data : undefined}
                // In the live preview a tick would be written under the editor's text: it is ticked there.
                tasksDisabled={save.isPending || !changes || preview}
                onToggleTask={toggleTask}
                onResolveComment={writeOn && !preview ? resolveComment : undefined}
                onCreateMissing={createMissing}
                highlight={highlight}
                find={finding}
                path={path}
                ruleNotice={ruleNotice}
              />
              </ReadActionsContext.Provider>
            </NoteQuery>
            </RenderBoundary>
            {!zen && <WordCountLine body={parts.body} frontmatter={parts.frontmatter} />}
            {zen && sourceType === "wikipedia" && <ArticleAttribution state={articleState} language={shownLanguage} />}
          </article>
        )}
        {note.data && drive && !zen && <DriveReadOnlyLine vault={vault!} path={path} marked={marked} />}
        {note.data && !panel && !zen && (
          <div className="print:hidden">
            <BacklinksList path={path} />
          </div>
        )}
      </div>
      {readAloud && note.data && <ReadAloud content={content} article={article} clicked={clickedLine} onEnd={readAloud.onEnd} />}
      {formula && (
        <PointMenu
          label={t("note.view.formula")}
          at={formula.at}
          onClose={() => setFormula(null)}
          items={[
            { label: t("note.view.copyLatex"), icon: Copy, onSelect: () => void copyLatex(formula.latex, formula.element) },
            ...(readActions.onEdit && formula.offset !== null ? [{ label: t("note.format.edit.formula"), icon: Pencil, onSelect: () => readActions.onEdit!(formula.offset!, formula.at.top) }] : []),
          ]}
        />
      )}
      {noteTool === "outline" && note.data && (!panel || zen) && <OutlineSheet headings={headings} onJump={jump} onClose={() => useEditor.getState().setNoteTool(null)} />}
      {noteTool === "addProperty" && note.data && mayWrite && !preview && <AddPropertyDialog name={addingName} onAdd={addProp} onClose={() => (setAddingName(""), useEditor.getState().setNoteTool(null))} />}
      {mode === "read" && note.data && writeOn && !preview && !zen && <CommentButton article={article} onComment={(target) => setCommenting({ ...target, content })} />}
      {commenting && <CommentDialog vault={vaultOf(path)} excerpt={commentTitle(commenting.excerpt)} onComment={addComment} onClose={() => setCommenting(null)} />}
      {editingQuery && <QueryEditorDialog path={path} content={editingQuery.content} block={editingQuery.index} onSave={saveQuery} onClose={() => setEditingQuery(null)} />}
    </>
  );
}

/**
 * The front matter as a compact block of properties (key, value; lists as chips), as Obsidian shows it. YAML this
 * can't take apart faithfully is shown as written. Write mode keeps it in the source, where it is edited. Where the
 * header already says it in words (`foldable`), the box folds to one line, as this device last chose; a change by
 * someone else, tinted, shows it open whatever the choice, with nothing to fold it that couldn't. With `onAdd` (write),
 * a box shown has + Add property at its bottom.
 */
/** The note a `not-related` entry names, as the server reads it: from the vault's top, `[[…]]` and `.md` optional. */
export const notRelatedPath = (vault: string, entry: string) => {
  const text = entry.trim().replace(/^\[\[(.*)\]\]$/, "$1").split("|")[0]!.trim().replace(/^\/+/, "");
  return `/${vault}/${/\.md$/i.test(text) ? text : `${text}.md`}`;
};

const entryTitle = (entry: string) => titleOf(notRelatedPath("v", entry));

const QUERY_KEYS: ReadonlySet<string> = new Set(["type", "params"]);

/** The front matter without the keys `hide` names, surgically: as written where it can't be taken apart. */
function without(yaml: string, hide: ReadonlySet<string> | undefined) {
  if (!hide) return yaml;
  try {
    return [...hide].reduce((text, key) => removeIn(text, [key]), yaml);
  } catch (e) {
    if (e instanceof BaseYamlError) return yaml;
    throw e;
  }
}

export function Properties({
  yaml: written,
  changed,
  still = false,
  foldable = false,
  onAdd,
  onSuggestAgain,
  vault = "",
  onFix,
  hide,
  hidden = false,
}: {
  yaml: string;
  changed: string | null;
  still?: boolean;
  foldable?: boolean;
  onAdd?: () => void;
  /** Takes an entry out of `not-related`, so its note is suggested again; the chips get an (x) only with it. */
  onSuggestAgain?: (entry: string) => void;
  /** The note's vault: where the vault reads its properties' types (spec 5.8), each name then opens its type menu. */
  vault?: string;
  /** Writes a value that doesn't fit its type as the one it already means (T4); the quick fix shows only with it. */
  onFix?: (key: string, value: string | number | boolean) => Promise<string | null>;
  /** Keys left out of the box: a query note's `type` and `params`, which its indicator shows (queries spec G1). */
  hide?: ReadonlySet<string>;
  /** Read mode hides the box on this device (W15); a change by someone else still shows it, tinted. */
  hidden?: boolean;
}) {
  const { t } = useTranslation();
  const yaml = useMemo(() => without(written, hide), [written, hide]);
  const props = useMemo(() => parseProperties(yaml), [yaml]);
  const [open, setOpen] = useStoredOpen();
  const port = useVaultPropertiesPort();
  const { properties, refusal: typeRefusal } = port.use(vault);
  const byName = useMemo(() => new Map([...(properties?.values() ?? [])].map((p) => [foldCase(p.name), p])), [properties]);
  const misfits = useMemo(() => (properties ? misfitsOf(yaml, declaredTypes(properties)) : new Map<string, Misfit>()), [properties, yaml]);
  const [menu, setMenu] = useState<string | null>(null);
  const [fixSaid, setFixSaid] = useState<{ key: string; text: string } | null>(null);
  const menuId = useId();
  const nameButtons = useRef(new Map<string, HTMLButtonElement>());
  const typed = (key: string): VaultProperty | undefined => (isBuiltIn(key) ? undefined : byName.get(foldCase(key)));
  const tint = changed ? { "data-changed": true, "data-writer": changed } : {};
  if (hidden && changed === null) return null;
  if (!props) {
    return (
      <pre
        aria-label={t("note.properties.label")}
        data-properties
        {...tint}
        className="mb-4 overflow-x-auto rounded-[10px] border border-line bg-surface px-3.5 py-2.5 font-mono text-[0.78125rem] leading-[1.6] whitespace-pre-wrap text-muted"
      >
        {yaml}
      </pre>
    );
  }
  if (props.length === 0) return null;
  const shown = !foldable || changed !== null || open;
  const disclosure = foldable && changed === null && (
    <button
      type="button"
      aria-expanded={shown}
      onClick={() => setOpen(!open)}
      className="mb-2 flex min-h-12 items-center gap-1.5 rounded-[8px] px-1 text-[0.8125rem] text-muted focus-visible:outline-2 focus-visible:outline-accent"
    >
      <ChevronRight aria-hidden size={14} className={shown ? "rotate-90" : ""} />
      {t("note.properties.count", { count: props.length })}
    </button>
  );
  if (!shown) return disclosure;
  return (
    <>
      {disclosure}
      <dl
        aria-label={t("note.properties.label")}
        data-properties
        {...tint}
        className={`${onAdd ? "mb-1" : "mb-4"} grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-[10px] border border-line bg-surface px-3.5 py-2.5 text-[0.875rem] leading-[1.5]`}
      >
        {props.map(({ key, value }, i) => {
          const type = typed(key);
          const misfit = misfits.get(key);
          const menuOpen = type !== undefined && menu === key;
          return (
          <div key={`${i}${key}`} className="contents">
            <dt className="truncate font-mono text-[0.75rem] leading-[1.3125rem] text-muted">
              {type ? (
                <button
                  type="button"
                  ref={(el) => void (el ? nameButtons.current.set(key, el) : nameButtons.current.delete(key))}
                  aria-label={t("note.properties.typeOf", { key })}
                  aria-expanded={menuOpen}
                  aria-controls={menuOpen ? `${menuId}-${i}` : undefined}
                  onClick={() => setMenu(menuOpen ? null : key)}
                  className={`max-w-full truncate rounded-[4px] text-left underline decoration-line underline-offset-4 focus-visible:outline-2 focus-visible:outline-accent ${menuOpen ? "text-accent-text" : ""}`}
                >
                  {key}
                </button>
              ) : (
                key
              )}
            </dt>
            <dd className="min-w-0 break-words text-text-body">
              {key === "tags" && frontmatterTags(value).length > 0 ? (
                <ul aria-label={t("note.properties.tags")} className="flex flex-wrap gap-1">
                  {frontmatterTags(value).map((tag, j) => (
                    <li key={j} className="flex">
                      <TagChip tag={tag} still={still} />
                    </li>
                  ))}
                </ul>
              ) : key === "not-related" && onSuggestAgain && (Array.isArray(value) || value) ? (
                <ul aria-label={t("note.properties.notRelated")} className="flex flex-wrap gap-1">
                  {(Array.isArray(value) ? value : [value]).map((v, j) => (
                    <li key={j} className="flex items-center gap-0.5 rounded-full bg-surface-2 pl-2 text-[0.8125rem] text-text-body">
                      {v}
                      <button
                        type="button"
                        aria-label={t("note.properties.suggestTitleAgain", { title: entryTitle(v) })}
                        title={t("note.properties.suggestAgain")}
                        onClick={() => onSuggestAgain(v)}
                        className="flex h-6 w-6 items-center justify-center rounded-full text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <X aria-hidden size={12} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : Array.isArray(value) ? (
                <ul className="flex flex-wrap gap-1">
                  {value.map((v, j) => (
                    <li key={j} className="rounded-full bg-surface-2 px-2 text-[0.8125rem] text-text-body">
                      {v}
                    </li>
                  ))}
                </ul>
              ) : (
                value || <span className="text-dim">—</span>
              )}
              {type && uiTypeOf(type) === "semantic" && (
                <span className="ml-2 rounded-full border border-line px-2 text-[0.71875rem] text-muted">{t("note.properties.meaning")}</span>
              )}
              {misfit && (
                <span className="flex flex-wrap items-center gap-x-2 text-[0.78125rem] text-warning">
                  <span>
                    <span aria-hidden>⚠ </span>
                    {t("note.properties.misfit", { key, type: t(`note.properties.types.${misfit.type}`) })}
                  </span>
                  {misfit.fix !== null && onFix && (
                    <button
                      type="button"
                      onClick={async () => {
                        const failed = await onFix(key, misfit.fix!);
                        setFixSaid(failed ? { key, text: failed } : null);
                      }}
                      className="font-bold text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      {t("note.properties.readAs", { type: t(`note.properties.types.${misfit.type}`) })}
                    </button>
                  )}
                </span>
              )}
              {fixSaid?.key === key && (
                <span role="alert" className="block text-[0.78125rem] text-warning">
                  {fixSaid.text}
                </span>
              )}
            </dd>
            {menuOpen && (
              <div className="col-span-2">
                <PropertyTypeMenu
                  id={`${menuId}-${i}`}
                  property={type}
                  refusal={typeRefusal}
                  onChange={(to) => port.setType(vault, type.name, to)}
                  onClose={() => {
                    setMenu(null);
                    nameButtons.current.get(key)?.focus();
                  }}
                />
              </div>
            )}
          </div>
          );
        })}
      </dl>
      {onAdd && (
        <button
          type="button"
          onClick={onAdd}
          className="mb-3 flex min-h-12 items-center gap-1.5 rounded-[8px] px-1 text-[0.8125rem] text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span aria-hidden>+</span> {t("note.addProperty.title")}
        </button>
      )}
    </>
  );
}

/**
 * Asks before a note goes: the API's `DELETE` answers only 204, so the notes that link to it (whose links then
 * lead nowhere) are named here first. Afterwards, if it was an open note (`open`), the folder's next note opens, or
 * the vaults, or in the split view the other pane stays; another note's deletion leaves the page as it is.
 */
/**
 * Moves a note to the trash and leaves its place, for the dialog and for the menus' Move to trash: the right pane
 * writing while the left pane's note goes is saved first, as Done saves it (`closePane`); if that fails, nothing is
 * trashed and the answer is "unsaved". `open`: the note is shown in a pane, which then shows what comes next.
 */
export function useTrashNote() {
  const remove = useDeleteNote();
  const navigate = useNavigate();
  const trash = async (path: string, open: boolean): Promise<"trashed" | "unsaved"> => {
    const s = useEditor.getState();
    if (s.panes.right && s.panes.left.path === path && writingSide(s) === "right") {
      await s.endWrite();
      if (writingSide(useEditor.getState()) !== null) return "unsaved";
    }
    const next = await remove.mutateAsync(path);
    const split = !!useEditor.getState().panes.right;
    useEditor.getState().forgetNote(path);
    if (open) {
      // In the split view its pane closes and the other stays, the only one; else the folder's next note opens.
      const { left } = useEditor.getState().panes;
      navigate(split && left.path ? noteUrl(left.path) : next ? noteUrl(next) : "/", { replace: true });
    }
    return "trashed";
  };
  return { trash, remove };
}

/**
 * Asks before a published note goes to the trash (UX package spec §0.5: its link is withdrawn, which Undo can't give
 * back), naming the notes whose links to it then lead nowhere.
 */
export function DeleteNoteDialog({ path, open = true, onClose }: { path: string; open?: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const backlinks = useBacklinks(path);
  const { trash, remove } = useTrashNote();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const sources = [...new Set((backlinks.data ?? []).map((b) => b.path))];
  // Only the owner learns what a deletion withdraws; a member's question would only tell her it is published.
  const vaults = useVaults();
  const own = !!vaults.data?.some((v) => v.name === vaultOf(path) && v.owner == null);
  // The vault's list, which holds no link: this question needs none.
  const published = !!usePublications(vaultOf(path), own).data?.publications.some((p) => p.path === path);

  const [unsaved, setUnsaved] = useState(false);

  const confirm = async () => {
    setUnsaved(false);
    try {
      if ((await trash(path, open)) === "unsaved") return setUnsaved(true);
      onClose();
    } catch {
      // `remove` says why, below.
    }
  };

  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center bg-black/55 p-3 sm:items-center">
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="delete-note-title" className="k-sheet flex w-full max-w-md flex-col gap-3 rounded-[16px] border border-line bg-surface p-[1.125rem]">
        <h2 id="delete-note-title" className="text-[1.25rem] font-bold text-text">
          {t("note.delete.title", { title: titleOf(path) })}
        </h2>
        {own && published && <p className="text-text-body">{t("note.delete.published")}</p>}
        {backlinks.isPending ? (
          <p className="text-sm text-muted">{t("note.delete.looking")}</p>
        ) : backlinks.isError ? (
          <p className="text-sm text-muted">{t("note.delete.lookFailed")}</p>
        ) : sources.length === 0 ? (
          <p className="text-sm text-muted">{t("note.delete.noLinks")}</p>
        ) : (
          <div>
            <p className="text-sm text-text-body">{t("note.delete.linksHere", { count: sources.length })}</p>
            <ul className="mt-1.5 flex max-h-40 flex-col gap-1 overflow-y-auto">
              {sources.map((s) => (
                <li key={s} className="flex items-baseline gap-2 text-text">
                  <span className="truncate">{titleOf(s)}</span>
                  <span className="truncate font-mono text-[0.6875rem] text-dim">{crumbOf(s)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {unsaved && (
          <p role="alert" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
            {t("note.delete.unsaved", { title: titleOf(path) })}
          </p>
        )}
        {remove.isError && (
          <p role="alert" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
            {errorText(remove.error)}
          </p>
        )}
        <div className="mt-1 flex gap-2.5">
          <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            disabled={remove.isPending}
            onClick={() => void confirm()}
            className={`${dangerButtonClass} flex-1`}
          >
            {t("note.delete.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Where a property's line starts in the note's frontmatter, for Write to put the caret there; the note's start if absent. */
function propertyOffset(content: string, name: string): number {
  const end = content.startsWith("---") ? content.indexOf("\n---", 3) : -1;
  if (end < 0) return 0;
  const line = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`, "m").exec(content.slice(0, end));
  return line?.index ?? 0;
}
