// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { isMac } from "../palette/usePaletteShortcut";
import { isKey } from "../shortcuts/keys";
import { Pencil } from "lucide-react";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker, type BlockerFunction, type Location } from "react-router-dom";
import { versionOf } from "eidolon-core/engine/version";
import { api, HttpError, isRefusal } from "../api/client";
import { selectable } from "../ai/compose";
import { useMayChange, useSaveNote, type NoteView } from "../api/notes";
import { besideOf, folderOf, inVault, titleOf, vaultOf } from "../api/paths";
import { goneVault, useDiscreet } from "../discreet/state";
import { LeaveDialog } from "../components/shownOnce";
import { createOffline, offlineWrites, useNotKeptHere, useOfflineDraft } from "../offline/writing";
import { useDesktop } from "../hooks/useDesktop";
import { topDialog } from "../hooks/useDialog";
import { useOffline } from "../offline/mode";
import { askFirst } from "../outside/store";
import FindBar from "../find/FindBar";
import { isFindKey, isReplaceKey } from "../find/keys";
import { PaneSide, useOpenNote } from "../shell/openInPane";
import { useEditor, type Pane, type Side } from "../state/editor";
import { useSession } from "../state/session";
import { isWindowLocation, useWindows } from "../windows/store";
import { blocksAt, type Block } from "./blocks/blockAt";
import { kindOf, useBlockEditor, type BlockKind } from "./blocks/BlockOverlay";
import { pastedRows, tableMarkdown, tablePaste } from "./blocks/pasteTable";
import { cellAt, recalculation } from "./blocks/recalculate";
import { tableInsertion } from "./blocks/tableModel";
import { newFormula } from "./blocks/formulaValue";
import { caretOf, headOf } from "./caretOf";
import { linkPaste } from "./linkPaste";
import { lineStart } from "./clickToSource";
import { BarButton, ChangeText, ElsewhereBar, GoneText, type useChangedElsewhere } from "./ChangedElsewhere";
import ConflictToast, { ConflictDiff } from "./ConflictToast";
import EditorToolbar from "./EditorToolbar";
import { useCalloutCompletion } from "./CalloutCompletion";
import { useLinkCompletion } from "./LinkCompletion";
import MarkdownToolbar from "./MarkdownToolbar";
import { useSpelling } from "./spelling/useSpelling";
import CodeMirrorSource from "./CodeMirrorSource";
import { cancelRename, scheduleRename } from "./nameFromHeading";
import type { SourceArea } from "./sourceArea";
import TemplateList from "./TemplateList";
import { emptyHeadingCaret } from "./newFromTemplate";
import { useAutosave } from "./useAutosave";
import { useCurlEnabled } from "../routes/MayFetch";
import { useVoiceReady } from "../voice/api";
import { noteLanguage } from "../voice/dictation";
import { useDictation } from "../voice/useDictation";
import { insertDictated } from "./dictate";
import { handoffable, openHandoff } from "../handoff/store";
import { SelectionCount } from "./WordCount";

/** Where the line below a note's heading starts, when the note (after its frontmatter) is that heading alone; else null. */
function belowOnlyHeading(text: string): number | null {
  const heading = /^(?:---\r?\n[\s\S]*?\r?\n---\r?\n)?# [^\r\n]*\r?\n/.exec(text);
  return heading && text.slice(heading[0].length).trim() === "" ? heading[0].length : null;
}

/**
 * Whether going from `from` to `to` leaves the editor of pane `side` in place: the left pane is the path, the right one
 * `beside`, which only a note's URL has.
 */
const keepsPane = (side: Side, from: Location, to: Location) =>
  side === "left" ? from.pathname === to.pathname : to.pathname.startsWith("/notes/") && besideOf(to.search) === besideOf(from.search);

/** How long the caret rests before the toolbar follows it into a block or out of one, as the live preview waits for typing. */
const BLOCK_PAUSE_MS = 250;

/** The innermost block of a kind that holds the selection. */
/** The Edit button's height: it stands on the line above its block. */
const EDIT_BUTTON_PX = 32;
const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

const blockOf = (blocks: Block[], kind: BlockKind) => blocks.findLast((b) => kindOf(b) === kind) ?? null;

/**
 * Write mode (MOBILE_EDITOR §4, §7): the raw Markdown in CodeMirror (ADR 0118; at least 16 px on a touch screen, so
 * iOS doesn't zoom), saved as the user types. Nothing leaves Write mode, the note or the page while text is unsaved without saving it first;
 * with a conflict or a failed save open, the user stays here and decides. A session that ends meanwhile leaves the
 * unsaved text in memory (never in storage), and the note opens with it again once the same user is back.
 */
export default function MarkdownEditor({
  path,
  note,
  elsewhere,
  takeScrollTop,
}: {
  path: string;
  note: NoteView;
  elsewhere?: ReturnType<typeof useChangedElsewhere>;
  /** Where the source starts scrolled to, asked once on mount: after a reload into a new release, where the writer was. */
  takeScrollTop?: () => number | undefined;
}) {
  const { t, i18n } = useTranslation();
  const save = useSaveNote(path);
  const queryClient = useQueryClient();
  const [draft] = useState(() => {
    const { draft } = useEditor.getState();
    const mine = draft?.path === path && draft.username === useSession.getState().user?.username;
    return mine && draft.text !== note.content ? draft : null;
  });
  const autosave = useAutosave(
    note,
    // Without a session a save can only fail (401); what is unsaved is kept as a draft instead (below). Offline it goes
    // into the copy on this device, which the offline sign-in opened.
    (content, version, options) =>
      useSession.getState().user || offlineWrites()
        ? save.mutateAsync({ content, version, ...options }).catch((e: unknown) => {
            // Refused for the level (a role lowered, the board's structure, the vault closing): by its code, never its text.
            if (isRefusal(e)) useEditor.getState().setRefused({ path, code: e.code, at: Date.now() });
            throw e;
          })
        : Promise.reject(new Error("Signed out")),
    draft,
  );
  const { value, status, conflict, change, saveNow, flush, keepMine, reload, offer, stop, resume, release, retry, unresolved, unsaved, savedText } = autosave;
  // Offline, the engine reads the unsaved text; a download that replaced the note under it is offered as online.
  useOfflineDraft(path, {
    text: () => unsaved()?.text ?? null,
    flush,
    replaced: (content) => {
      if (content === null) void queryClient.invalidateQueries({ queryKey: ["note", path], exact: true });
      else void versionOf(content).then((version) => offer({ content, version }) && setDiff(true));
    },
  });
  const openNote = useOpenNote();
  // The pane the editor is in: what it holds while a navigation waits for its save, and where its new note opens.
  const side = useContext(PaneSide) ?? "left";
  // The source, CodeMirror through the surface the toolbars, completions and block editors use.
  const textarea = useRef<SourceArea | null>(null);
  // Taken once the editor is there, not as it renders: React may throw a render away and begin again, with nothing left to take.
  useLayoutEffect(() => {
    const top = takeScrollTop?.();
    if (top && textarea.current) textarea.current.scrollTop = top;
  }, [takeScrollTop]);
  const [diff, setDiff] = useState(false);
  // A version written elsewhere is shown, never put in place of the user's text; "Keep writing" hides it.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const gone = !!elsewhere?.gone;
  const goneRef = useRef(gone);
  goneRef.current = gone;
  const newer = gone ? null : elsewhere?.change;
  useEffect(() => {
    if (gone) stop();
    else resume();
  }, [gone, stop, resume]);
  const [keepProblem, setKeepProblem] = useState<string | null>(null);

  /** The text as a new note beside where the note was: `plan (kept).md`, else `plan (kept 2).md` …, opened in Write mode. */
  const saveAsNew = async () => {
    setKeepProblem(null);
    const text = value;
    for (let i = 1; i <= 20; i++) {
      const target = `${folderOf(path)}/${titleOf(path)} (kept${i === 1 ? "" : ` ${i}`}).md`;
      try {
        if (offlineWrites()) await createOffline(target, text);
        else {
          const { response } = await api.PUT("/api/notes/{vault}/{path}", { params: { path: { vault: vaultOf(target), path: inVault(target) } }, body: { content: text } });
          if (response.status === 409) continue;
          if (!response.ok) break;
        }
      } catch (e) {
        if (e instanceof HttpError && e.status === 409) continue;
        break;
      }
      release();
      void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(target)] });
      openNote(target, { side, mode: "write" });
      return;
    }
    setKeepProblem(t("note.editor.keepFailed"));
  };
  const copy = () => void navigator.clipboard?.writeText(value).catch(() => setKeepProblem(t("note.editor.copyFailed")));
  const viewNewer = async () => {
    await queryClient.refetchQueries({ queryKey: ["note", path], exact: true });
    const fresh = queryClient.getQueryData<NoteView>(["note", path]);
    if (fresh && offer({ content: fresh.content, version: fresh.version })) setDiff(true);
  };
  const completion = useLinkCompletion(path, textarea);
  const callouts = useCalloutCompletion(textarea);
  // From the desktop breakpoint on, the editor toolbar sits above the text; the bar below keeps Templates and Done.
  const desktop = useDesktop();
  const toolbarKeys = useRef<((e: KeyboardEvent) => void) | null>(null);
  const onToolbarKeys = useCallback((handler: (e: KeyboardEvent) => void) => {
    toolbarKeys.current = handler;
  }, []);
  const focusMode = useEditor((s) => s.focusMode);
  const spelling = useSpelling(path, value, textarea);
  useEffect(() => () => useEditor.getState().setFocusMode(false), []);
  // Dictation (voice spec, decision 7), where voice is offered: in the note's language, else the interface's. It stops
  // as the editor goes, leaving Write mode, and when another note opens in it.
  const voice = useVoiceReady("dictate");
  const dictated = useRef(false);
  const dictation = useDictation(voice, (text) => {
    if (!textarea.current) return;
    insertDictated(textarea.current, text);
    dictated.current = true;
  });
  const { stop: stopDictation, abort: abortDictation } = dictation;
  // Another note: the last words would land in it, so they go.
  useEffect(() => abortDictation, [path, abortDictation]);
  const dictating = dictation.status !== "off";
  // Once a dictation that wrote something ends, the agent is offered to clean the transcript up (ADR 0100).
  const [offerHandoff, setOfferHandoff] = useState(false);
  useEffect(() => {
    if (dictating || !dictated.current) return;
    dictated.current = false;
    setOfferHandoff(true);
  }, [dictating]);
  useEffect(() => setOfferHandoff(false), [path]);
  const startDictation = () => dictation.start(noteLanguage(textarea.current?.value ?? value) ?? i18n.resolvedLanguage?.slice(0, 2) ?? null);
  const dictate = voice
    ? {
        on: dictating,
        toggle: () =>
          dictating ? stopDictation() : voice.askDictate ? askFirst({ provider: "elevenlabs", what: "dictate", then: startDictation }) : startDictation(),
      }
    : null;
  // Attachment: the files picked go into the note's folder by way of the upload sheet, and those written are embedded
  // at the caret, one per line, as Obsidian writes them.
  const offline = useOffline();
  const uploads = useMayChange(path, true) && !offline;
  const picker = useRef<HTMLInputElement>(null);
  const attach = (files: FileList | null) => {
    if (!files?.length) return;
    const picked = [...files].map((file) => ({ path: file.name, file }));
    useEditor.getState().openUpload(folderOf(path), picked, true, (paths) => {
      const area = textarea.current;
      if (!area) return;
      const at = area.selectionEnd;
      const text = paths.map((p) => `![[${p}]]`).join("\n");
      area.edit({ start: at, end: at, text, selStart: at + text.length, selEnd: at + text.length });
    });
  };
  // The block editors (their spec §3): the toolbar follows the caret once it rests; a press or Alt+Enter asks afresh.
  const curl = useCurlEnabled();
  const blockEditor = useBlockEditor(textarea, titleOf(path), path, curl);
  const [here, setHere] = useState<Record<BlockKind, boolean>>({ table: false, formula: false, python: false });
  const blockPause = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The Edit button beside the block the caret rests in (Chris, 2026-12-04: Alt+Enter alone is hard to find), always
  // there, on the line above the block's first, at the frame's right.
  const [editHere, setEditHere] = useState<{ kind: BlockKind; start: number } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [editTop, setEditTop] = useState<number | null>(null);
  const placeEdit = useCallback(() => {
    const area = textarea.current;
    if (!area || !frame.current || !editHere) return setEditTop(null);
    const lineTop = caretOf(area, area.value.lastIndexOf("\n", editHere.start - 1) + 1).top - frame.current.getBoundingClientRect().top;
    setEditTop(Math.max(4, Math.min(lineTop - EDIT_BUTTON_PX, frame.current.clientHeight - EDIT_BUTTON_PX - 4)));
  }, [editHere]);
  useLayoutEffect(placeEdit, [placeEdit]);
  const followBlocks = useCallback(() => {
    clearTimeout(blockPause.current);
    blockPause.current = setTimeout(() => {
      const area = textarea.current;
      if (!area) return;
      const blocks = blocksAt(area.value, area.selectionStart, area.selectionEnd);
      const table = !!blockOf(blocks, "table");
      const formula = !!blockOf(blocks, "formula");
      const python = !!blockOf(blocks, "python");
      setHere((h) => (h.table === table && h.formula === formula && h.python === python ? h : { table, formula, python }));
      const inner = blocks.at(-1);
      setEditHere((e) => (inner ? (e?.start === inner.start && e.kind === kindOf(inner) ? e : { kind: kindOf(inner), start: inner.start }) : null));
    }, BLOCK_PAUSE_MS);
  }, []);
  useEffect(() => {
    followBlocks();
    return () => clearTimeout(blockPause.current);
  }, [followBlocks]);
  /** The editor of `kind` on the block at the caret, else on a new one: a table by the caret's line, a formula from the selection. */
  const editBlock = (kind: BlockKind) => {
    const area = textarea.current;
    if (!area) return;
    const { selectionStart: start, selectionEnd: end } = area;
    const block = blockOf(blocksAt(area.value, start, end), kind);
    // A Python block is only edited where it is; the caret has moved out of it since the bar showed.
    if (!block && kind === "python") return;
    if (!block && kind === "table") {
      const { target, before, after } = tableInsertion(area.value, end);
      return blockEditor.edit(kind, target, { before, after });
    }
    blockEditor.edit(kind, block ?? newFormula(area.value, start, end));
  };
  // Table from the web (update tables from source spec §5.3): a new table at the caret, its editor opened on From a source….
  const tableFromWeb = curl
    ? () => {
        const area = textarea.current;
        if (!area) return;
        const { target, before, after } = tableInsertion(area.value, area.selectionEnd);
        blockEditor.edit("table", target, { before, after }, undefined, true);
      }
    : null;
  // Formula cells kept current (table formulas spec §5a). The table cell the caret is in, which typing takes along (a
  // `|` typed makes a new cell, not a cell left), and whether it was typed in: a caret then moving out of it recalculates.
  const cell = useRef<{ key: string | null; typed: boolean }>({ key: null, typed: false });
  const edited = useRef(false);
  const typedIn = (area: SourceArea) => {
    edited.current = true;
    cell.current = { key: cellAt(area.value, area.selectionStart), typed: true };
  };
  const moved = (area: SourceArea) => {
    const key = cellAt(area.value, area.selectionStart);
    if (key === cell.current.key) return;
    const left = cell.current.key !== null && cell.current.typed;
    cell.current = { key, typed: false };
    if (!left) return;
    const edit = recalculation(area.value, undefined, area.selectionStart, area.selectionEnd);
    if (!edit) return;
    area.edit(edit);
    // The recalculation is no typing of the user's.
    cell.current = { key: cellAt(area.value, area.selectionStart), typed: false };
  };
  // Paste as a table (block editors spec §4.6): rows from a spreadsheet become a table at once, CSV text stays text;
  // either way, until the next key, the hint offers the other. Ctrl+Shift+V pastes text as it is.
  const [pasted, setPasted] = useState<{ start: number; text: string; plain: string; table: boolean } | null>(null);
  const asText = useRef(false);
  const onPaste = (e: ClipboardEvent, area: SourceArea) => {
    const plainOnly = asText.current;
    asText.current = false;
    setPasted(null);
    const plain = e.clipboardData?.getData("text/plain") ?? "";
    if (plainOnly || plain === "") return;
    const link = linkPaste(area.value, area.selectionStart, area.selectionEnd, plain);
    if (link) {
      e.preventDefault();
      return area.edit(link);
    }
    // A spreadsheet (Excel, Sheets, LibreOffice, Numbers) puts its cells on the clipboard as an HTML table too.
    const fromSheet = /<table[\s>]/i.test(e.clipboardData?.getData("text/html") ?? "");
    const rows = pastedRows(plain, fromSheet ? "\t" : undefined);
    const { selectionStart: start, selectionEnd: end, value: source } = area;
    const edit = rows && tablePaste(source, start, end, tableMarkdown(rows));
    if (!edit) return;
    // CodeMirror writes a pasted line break as LF.
    const text = plain.replace(/\r\n?/g, "\n");
    if (!fromSheet) return setPasted({ start, text, plain: text, table: false });
    e.preventDefault();
    area.edit(edit);
    setPasted({ start: edit.start, text: edit.text, plain: text, table: true });
  };
  /** Turns the paste into the other: the table back into the text, the text into a table; one step of Undo either way. */
  const switchPaste = () => {
    const area = textarea.current;
    setPasted(null);
    if (!area || !pasted || area.value.slice(pasted.start, pasted.start + pasted.text.length) !== pasted.text) return;
    const { start, text, plain } = pasted;
    const end = start + text.length;
    if (pasted.table) return area.edit({ start, end, text: plain, selStart: start + plain.length, selEnd: start + plain.length });
    const rows = pastedRows(plain);
    const edit = rows && tablePaste(area.value, start, end, tableMarkdown(rows));
    if (edit) area.edit(edit);
  };
  const onKeyDown = (e: KeyboardEvent, area: SourceArea) => {
    if (!["Control", "Shift", "Alt", "Meta"].includes(e.key)) setPasted(null);
    asText.current = e.key.toLowerCase() === "v" && e.shiftKey && (e.ctrlKey || e.metaKey) && !e.altKey;
    // Alt+Enter (⌥+Enter on a Mac, by the key's place) opens the block at the caret; elsewhere the key goes on as it would.
    if (e.code === "Enter" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const block = blocksAt(area.value, area.selectionStart, area.selectionEnd).at(-1);
      if (block) {
        e.preventDefault();
        blockEditor.edit(kindOf(block), block);
        return;
      }
    }
    if (callouts.onKeyDown(e)) return;
    completion.onKeyDown(e);
    toolbarKeys.current?.(e);
  };
  /** What typing (or an edit by a tool) and a moved caret set going, in either editor. */
  const typed = (area: SourceArea, text: string) => {
    change(text);
    typedIn(area);
    completion.follow();
    callouts.follow();
    followBlocks();
  };
  // The selection's text while there is one (W3), for its word count.
  const [selection, setSelection] = useState("");
  const selected = (area: SourceArea) => {
    setSelection(area.selectionStart === area.selectionEnd ? "" : area.value.slice(area.selectionStart, area.selectionEnd));
    moved(area);
    completion.follow();
    callouts.follow();
    publish();
    publishSelected();
    followBlocks();
  };
  const templates = useEditor((s) => s.templates);
  // Why a template's properties weren't added, until the list is opened again.
  const [templateHint, setTemplateHint] = useState<string | null>(null);
  const discardId = useId();
  useEffect(() => () => useEditor.getState().setTemplates(false), []);
  // However the list opens, from the toolbar or the palette.
  useEffect(() => {
    if (templates) setTemplateHint(null);
  }, [templates]);
  // The find bar (find and replace spec): Ctrl+F opens it, Ctrl+H with the replace row; while it is open, it has the keys.
  const [finding, setFinding] = useState<{ replace: boolean } | null>(null);
  // The textarea, once mounted: the bar works on it.
  const [findIn, setFindIn] = useState<SourceArea | null>(null);
  useEffect(() => {
    if (finding) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const replace = isReplaceKey(e);
      if ((!replace && !isFindKey(e)) || e.defaultPrevented || topDialog() || useEditor.getState().focused !== side) return;
      e.preventDefault();
      setFinding({ replace });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [finding, side]);
  const toggleTemplates = () => {
    useEditor.getState().setTemplates(!templates);
    if (templates) textarea.current?.focus({ preventScroll: true });
  };

  // Before the browser paints: the editor is there focused, also when it arrives late (it is loaded on first use).
  useLayoutEffect(() => {
    const area = textarea.current;
    area?.focus({ preventScroll: true });
    // A new note, also one from a template: the caret after its empty `# `, where the title goes (a focus by script
    // leaves it at the start in Chrome).
    const title = area ? emptyHeadingCaret(area.value) : null;
    if (title !== null) area!.setSelectionRange(title, title);
    // A note that is only its heading (a day note, an entry made on a day): the caret on the line below, to write there.
    const below = area ? belowOnlyHeading(area.value) : null;
    if (below !== null) area!.setSelectionRange(below, below);
    setFindIn(area);
    // Started by a click into the pane's text: the caret where it was clicked, its line where the click was on screen.
    // By Ctrl+H in Read mode: there, at the first block in view, with find and replace open.
    const at = useEditor.getState().writeAt;
    if (!area || at?.path !== path || at.side !== side) return;
    useEditor.getState().setWriteAt(null);
    const offset = Math.min(at.offset, area.value.length);
    area.setSelectionRange(offset, offset);
    const caret = caretOf(area);
    area.scrollTop += caret.top - (at.y - (caret.bottom - caret.top) / 2);
    if (at.replace) setFinding({ replace: true });
    // By a block's Edit in Read mode: its editor, and Read mode again once it closes.
    const block = at.block ? blocksAt(area.value, offset).at(-1) : undefined;
    if (block) blockEditor.edit(kindOf(block), block, undefined, () => void useEditor.getState().endWrite());
  }, []);

  // Leaving Write mode: Read mode shows the caret's line where the caret was on screen.
  useLayoutEffect(
    () => () => {
      const area = textarea.current;
      if (!area?.isConnected) return;
      const line = area.value.slice(0, area.selectionStart).split("\n").length;
      useEditor.getState().setReadFrom({ path, side, line, y: caretOf(area).top, at: Date.now() });
    },
    [path, side],
  );

  useEffect(() => {
    useEditor.getState().setCaretAt(() => caretOf(textarea.current!));
    return () => useEditor.getState().setCaretAt(null);
  }, []);

  // The text as it stands and the caret's line, for what follows the writing (the side panel's outline).
  const publish = useCallback(() => {
    const area = textarea.current;
    if (!area) return;
    const caretLine = (area.value.slice(0, headOf(area)).match(/\n/g)?.length ?? 0) + 1;
    // It runs on every change and every selection event, often both for one keystroke: unchanged, nothing to tell.
    const { live, setLive } = useEditor.getState();
    if (live?.path === path && live.text === area.value && live.caretLine === caretLine) return;
    setLive({ path, text: area.value, caretLine });
  }, [path]);
  // What is selected, for the AI actions' menu (deepened AI actions spec §1).
  const publishSelected = useCallback(() => {
    const area = textarea.current;
    if (!area) return;
    const { selectionStart: from, selectionEnd: to } = area;
    const { selected, setSelected } = useEditor.getState();
    if (!selectable(area.value, from, to)) return selected ? setSelected(null) : undefined;
    if (selected?.path !== path || selected.from !== from || selected.to !== to) setSelected({ path, from, to });
  }, [path]);
  useEffect(() => () => useEditor.getState().setSelected(null), []);
  useEffect(() => {
    publish();
    publishSelected();
  }, [publish, publishSelected, value]);
  useEffect(() => () => useEditor.getState().setLive(null), []);
  useEffect(() => {
    // The line at the textarea's top, as Read mode puts a heading jumped to at the page's.
    useEditor.getState().setGoToLine((line) => {
      const area = textarea.current;
      if (!area) return;
      const at = lineStart(area.value, line);
      area.setSelectionRange(at, at);
      area.focus({ preventScroll: true });
      // Below the text's own padding: CodeMirror's content's, named by the id.
      const text = frame.current?.querySelector<HTMLElement>("#markdown-source");
      const inset = text ? text.clientTop + (parseFloat(getComputedStyle(text).paddingTop) || 0) : 0;
      area.scrollTop += caretOf(area).top - area.getBoundingClientRect().top - inset;
      publish();
    });
    return () => useEditor.getState().setGoToLine(null);
  }, [publish]);

  useEffect(() => {
    // Taken: from here on the editor holds the text.
    if (useEditor.getState().draft) useEditor.getState().setDraft(null);
  }, []);

  useEffect(() => {
    // The session ended under the editor (a 401): the user is gone, and whose it was is still known. A sign-out
    // forgets that, as the user chose to leave.
    return () => {
      const { user, previousUser } = useSession.getState();
      const text = unsaved();
      if (!user && previousUser && text) useEditor.getState().setDraft({ username: previousUser, path, ...text });
    };
  }, [path, unsaved]);

  useEffect(() => {
    // Mounted again at once (StrictMode): that was no leaving Write mode.
    cancelRename(path);
    return () => {
      // Write mode ended (Read, another note, another page) with everything saved: an untitled note takes its name
      // from the heading it was saved with. Never with text unsaved: the move would leave it behind.
      if (!unresolved() && !goneRef.current) scheduleRename(queryClient, path, savedText());
    };
  }, [path, unresolved, savedText, queryClient]);

  useEffect(() => {
    useEditor.getState().setBeforeRead(async ({ reread = true } = {}) => {
      // The text written for good: its formula cells current, where it was changed in this Write session (merely
      // opening and leaving a note writes no version).
      const area = textarea.current;
      const edit = area && edited.current ? recalculation(area.value, undefined, area.selectionStart, area.selectionEnd) : null;
      if (area && edit) {
        area.setRangeText(edit.text, edit.start, edit.end);
        area.setSelectionRange(edit.selStart, edit.selEnd);
        change(area.value);
      }
      const done = await flush();
      // A read of the note that started before the last save (a focus refetch) may answer after it, with the
      // older version: asked again, Read mode shows what was saved.
      if (done && reread) void queryClient.invalidateQueries({ queryKey: ["note", path], exact: true });
      return done;
    }, unsaved);
    return () => useEditor.getState().setBeforeRead(null);
  }, [flush, queryClient, path, unsaved, change]);

  useEffect(() => {
    useEditor.getState().setPutText({
      path,
      put: async (base, next) => {
        const area = textarea.current;
        const ends = (text: string) => text.replace(/\r\n?/g, "\n");
        if (!area || area.value !== ends(base)) return false;
        const [was, now] = [area.value, ends(next)];
        // Only what differs is replaced, so the rest keeps its marks and the undo step is the change itself.
        let start = 0;
        while (start < was.length && start < now.length && was[start] === now[start]) start++;
        let same = 0;
        while (same < was.length - start && same < now.length - start && was[was.length - 1 - same] === now[now.length - 1 - same]) same++;
        const text = now.slice(start, now.length - same);
        if (was === now) return true;
        area.edit({ start, end: was.length - same, text, selStart: start + text.length, selEnd: start + text.length });
        change(area.value);
        // A save that fails or meets a newer version is the editor's to show: the text is in it, and undone there.
        await flush();
        return true;
      },
    });
    return () => useEditor.getState().setPutText(null);
  }, [path, change, flush]);

  useEffect(() => {
    // Mobile browsers rarely fire beforeunload (iOS Safari never): hidden and pagehide are the last moments to
    // save, and keepalive lets the request outlive the page. Nothing is kept on the device instead (no plaintext).
    const leaving = () => saveNow({ keepalive: true });
    const onHidden = () => document.visibilityState === "hidden" && leaving();
    const warn = (e: BeforeUnloadEvent) => {
      if (!unresolved()) return;
      e.preventDefault();
      // Older browsers ask only when returnValue is set.
      e.returnValue = "";
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", leaving);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", leaving);
      window.removeEventListener("beforeunload", warn);
    };
  }, [saveNow, unresolved]);

  useEffect(() => {
    // Ctrl+S (Cmd+S on a Mac) is Done, not the browser's Save page: a failed save or a conflict keeps Write mode, as
    // Done does. With a dialog open over the editor it does nothing new.
    const onKeyDown = (e: KeyboardEvent) => {
      // Ctrl+E (Cmd+E) toggles Read and Write, as in Obsidian: here it is Read, the way Done goes.
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || topDialog()) return;
      if (!isKey(e, "S", "KeyS") && !isKey(e, "E", "KeyE")) return;
      e.preventDefault();
      void useEditor.getState().endWrite();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // Opening another note in the editor's pane: openNote() has already moved the store on (and to Read mode) when the
  // navigation comes here. While saves are pending the pane goes back to this note, and on to the other once they are
  // done. A navigation that leaves this pane as it is (the other pane's note) needn't wait.
  const held = useRef<(Pane & { path: string }) | null>(null);
  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => {
      // A session that ended goes to sign-in regardless; the text can't be saved without one.
      if (keepsPane(side, currentLocation, nextLocation) || nextLocation.pathname === "/signin" || !unresolved()) return false;
      // A window opens over the note, and closes back to it: the editor stays, and so does what it holds unsaved.
      if (isWindowLocation(nextLocation)) return false;
      // Back to the note behind the window: only where this pane's note stays as it is there (the other pane's may change).
      const behind = useWindows.getState().behind;
      if (isWindowLocation(currentLocation) && behind && keepsPane(side, behind, nextLocation)) return false;
      // A discreet note on its way out with the vaults hidden again: the hide has held what is unsaved (`hold`), and
      // the note goes with its vault. Blocked, the hidden note would stay on screen, put back as the open note. An
      // ordinary note keeps its guard, and so does this one until the hide has its text: until the mode is reset, its
      // vault is still among the names shown (a vault hidden before, and shown again since, is in `gone` all along).
      // Nothing is saved from here on: the editor going would send the held text a second time.
      const discreet = useDiscreet.getState();
      if (discreet.hiding && goneVault(discreet, vaultOf(path))) {
        stop();
        return false;
      }
      const pane = useEditor.getState().panes[side];
      held.current = pane?.path ? { path: pane.path, mode: pane.mode } : null;
      // Also where the pane is gone from the store (the left one's note deleted elsewhere): without it this editor would
      // be unmounted while the navigation waits, and the navigation never go on. Once saved, the URL closes the pane.
      useEditor.getState().setPane(side, { path, mode: "write" });
      return true;
    },
    [path, side, unresolved, stop],
  );
  const blocker = useBlocker(shouldBlock);
  // Offline in a vault this device doesn't keep, a save has nowhere to go: leaving asks to discard the text or stay.
  const notKept = useNotKeptHere(path);
  const [discarding, setDiscarding] = useState(false);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    void flush().then((done) => {
      if (!done) return notKept ? setDiscarding(true) : blocker.reset();
      blocker.proceed();
      if (held.current) useEditor.getState().setPane(side, held.current);
    });
  }, [blocker, flush, side, notKept]);
  const stay = () => {
    setDiscarding(false);
    blocker.reset?.();
  };
  const discard = () => {
    // Nothing is saved from here on, also not as the editor goes.
    stop();
    setDiscarding(false);
    blocker.proceed?.();
    if (held.current) useEditor.getState().setPane(side, held.current);
  };

  // The toast's buttons took the focus; it goes back to the text, so typing and Ctrl+Z work there and not on the page.
  const chooseKeepMine = () => {
    setDiff(false);
    void keepMine();
    textarea.current?.focus({ preventScroll: true });
  };
  const chooseReload = () => {
    setDiff(false);
    reload();
    textarea.current?.focus({ preventScroll: true });
  };

  return (
    <>
      {gone && (
        <ElsewhereBar
          actions={
            <>
              <BarButton onClick={copy}>{t("note.editor.copyText")}</BarButton>
              <BarButton onClick={() => void saveAsNew()}>{t("note.editor.saveAsNew")}</BarButton>
            </>
          }
        >
          <GoneText movedTo={elsewhere?.movedTo ?? null} /> {t("note.editor.goneKept")}
          {keepProblem && <span className="block text-text">{keepProblem}</span>}
        </ElsewhereBar>
      )}
      {!conflict && newer && dismissed !== newer.version && (
        <ElsewhereBar
          actions={
            <>
              <BarButton onClick={() => void viewNewer()}>{t("note.editor.viewNewer")}</BarButton>
              <BarButton onClick={() => setDismissed(newer.version)}>{t("note.editor.keepWriting")}</BarButton>
            </>
          }
        >
          <ChangeText change={newer} write />
        </ElsewhereBar>
      )}
      {/* The phone's bar attaches too (Insert row). */}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label={t("note.format.attachment")}
        onChange={(e) => {
          attach(e.target.files);
          e.target.value = "";
        }}
      />
      {desktop && (
        <>
          <EditorToolbar
            textarea={textarea}
            onAttach={uploads ? () => picker.current?.click() : null}
            focus={{ on: focusMode, toggle: () => useEditor.getState().setFocusMode(!focusMode) }}
            onRead={() => void useEditor.getState().endWrite()}
            onKeys={onToolbarKeys}
            here={here}
            onBlock={editBlock}
            onTableFromWeb={tableFromWeb}
            dictation={dictate}
            spelling={spelling.spelling}
          />
        </>
      )}
      {finding && findIn && (
        <FindBar area={findIn} value={value} replace={finding.replace} onClose={() => setFinding(null)} />
      )}
      {dictating && (
        <div className="flex flex-none items-baseline gap-2 border-b border-line bg-bg px-[1.375rem] py-1.5 text-sm">
          <span role="status" className="flex-none font-medium text-accent-text">
            {t(`voice.dictation.${dictation.status === "off" ? "starting" : dictation.status}`)}
          </span>
          {/* Not in the text yet, nor announced: the committed passage is, in the text. */}
          <span aria-hidden className="min-w-0 text-muted italic">
            {dictation.partial}
          </span>
        </div>
      )}
      {dictation.error && (
        <div role="alert" className="mx-3 mt-2 flex flex-none items-center rounded-[0.75rem] border border-line bg-surface-2 py-1 pr-1.5 pl-3.5 text-sm text-text">
          <span className="mr-0.5 flex-1">{dictation.error}</span>
          <button type="button" onClick={dictation.dismiss} className="min-h-11 px-1.5 font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
            {t("common.close")}
          </button>
        </div>
      )}
      {offerHandoff && !dictation.error && !offline && handoffable(path) && (
        <div role="status" className="mx-3 mt-2 flex flex-none items-center rounded-[0.75rem] border border-line bg-surface-2 py-1 pr-1.5 pl-3.5 text-sm text-text">
          <span className="mr-0.5 flex-1">{t("voice.dictation.handoff")}</span>
          <button
            type="button"
            onClick={() => {
              setOfferHandoff(false);
              openHandoff(path, t("handoff.voiceSuggestion"));
            }}
            className="min-h-11 px-1.5 font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            {t("voice.dictation.handoffGo")}
          </button>
          <button type="button" onClick={() => setOfferHandoff(false)} className="min-h-11 px-1.5 font-medium text-muted focus-visible:outline-2 focus-visible:outline-accent">
            {t("common.close")}
          </button>
        </div>
      )}
      {/* One frame for the text and, behind it, the find bar's marks. */}
      <div ref={frame} className="relative isolate flex min-h-0 flex-1 flex-col bg-bg">
        <CodeMirrorSource
          area={textarea}
          value={value}
          label={t("note.editor.source")}
          attributes={{ ...completion.textareaProps, ...callouts.textareaProps }}
          on={{
            change: (text) => typed(textarea.current!, text),
            select: () => textarea.current && selected(textarea.current),
            keyDown: (e) => onKeyDown(e, textarea.current!),
            paste: (e) => onPaste(e, textarea.current!),
            scroll: placeEdit,
            blur: () => saveNow(),
          }}
          typewriter={focusMode}
          spelling={spelling.editor}
        className="relative z-[1] min-h-0 w-full flex-1 font-mono text-(length:--write-size) pointer-coarse:text-[max(var(--write-size),16px)]"
        />
        {selection && <SelectionCount text={selection} />}
        {editHere && editTop !== null && !blockEditor.editing && (
          <button
            type="button"
            title={`${t(`note.format.edit.${editHere.kind}`)} (${isMac() ? "⌥" : "Alt"}+Enter)`}
            aria-keyshortcuts="Alt+Enter"
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={() => editBlock(editHere.kind)}
            style={{ top: editTop, height: EDIT_BUTTON_PX }}
            className="absolute right-4 z-[2] flex items-center gap-1.5 rounded-[8px] border border-line bg-surface px-2.5 text-sm text-text shadow-sm hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Pencil size={15} strokeWidth={1.9} aria-hidden />
            {t(`note.format.edit.${editHere.kind}`)}
          </button>
        )}
      </div>
      {status === "error" && (
        <div role="alert" aria-label={t("note.editor.notSaved")} className="mx-3 mb-2 flex flex-none items-center rounded-[12px] border border-line bg-surface-2 py-1 pr-1.5 pl-3.5 text-sm text-text">
          <span className="mr-0.5">{t("note.editor.notSavedLead")}</span>
          <button type="button" onClick={retry} className="min-h-11 px-1.5 font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
            {t("note.editor.retry")}
          </button>
        </div>
      )}
      {conflict && <ConflictToast onReload={chooseReload} onKeepMine={chooseKeepMine} onViewDiff={() => setDiff(true)} />}
      {diff && conflict && <ConflictDiff theirs={conflict.content} mine={value} onReload={chooseReload} onKeepMine={chooseKeepMine} onClose={() => setDiff(false)} />}
      {completion.list}
      {callouts.list}
      {/* Mounted throughout, so that a screen reader announces the hint when its text arrives. */}
      <div role="status" aria-label={t("note.editor.paste")} className="flex-none">
        {pasted && (
          <p className="mx-3 mb-2 flex items-center rounded-[12px] border border-line bg-surface-2 py-1 pr-1.5 pl-3.5 text-sm text-text">
            <span className="mr-0.5">{pasted.table ? t("note.editor.pastedTable") : t("note.editor.looksLikeTable")}</span>
            <button type="button" onClick={switchPaste} className="min-h-11 px-1.5 font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
              {pasted.table ? t("note.editor.pasteAsText") : t("note.editor.makeTable")}
            </button>
          </p>
        )}
      </div>
      <div role="status" aria-label={t("note.editor.template")} className="flex-none">
        {templateHint && <p className="mx-3 mb-2 rounded-[12px] border border-line bg-surface-2 px-3.5 py-2 text-sm text-text">{templateHint}</p>}
      </div>
      {templates && <TemplateList path={path} textarea={textarea} onHint={setTemplateHint} />}
      {discarding && (
        <LeaveDialog
          id={discardId}
          title={t("note.editor.discardTitle")}
          text={t("note.editor.discardText", { vault: vaultOf(path) })}
          leaveLabel={t("note.editor.discard")}
          onStay={stay}
          onLeave={discard}
        />
      )}
      {blockEditor.overlay}
      <MarkdownToolbar
        textarea={textarea}
        tools={!desktop}
        onDone={() => void useEditor.getState().endWrite()}
        onTemplates={toggleTemplates}
        templatesOpen={templates}
        here={here}
        onBlock={editBlock}
        onAttach={uploads ? () => picker.current?.click() : null}
        onTableFromWeb={tableFromWeb}
        dictation={dictate}
        spelling={spelling.spelling}
      />
    </>
  );
}
