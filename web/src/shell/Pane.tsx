// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { isDrive, mayChange, refusalSentence, useFileMarks, useSourceType, useLevel, useNoteText, useVaults } from "../api/notes";
import { handoffable, handoffState, openHandoff } from "../handoff/store";
import { titleOf, vaultOf, type NoteAt } from "../api/paths";
import { NO_SUCH_NOTE } from "../discreet/errorText";
import { useDiscreet, useGoneWithVaults } from "../discreet/state";
import NoteView from "../note/NoteView";
import { useOffline } from "../offline/mode";
import QueryIndicator, { useQueryShape } from "../queries/edit/QueryIndicator";
import { useKeptWritable, useNotKeptHere } from "../offline/writing";
import { previewSide, useEditor, type Side } from "../state/editor";
import { startWrite } from "./ModeToggle";
import NoteBar from "./NoteBar";
import ZenBar from "./ZenBar";
import { askFirst } from "../outside/store";
import { runAll, runOutOfDate, useRunAll } from "../python/runAll";
import VariablesPanel, { toggleVariables, useVariablesOpen } from "../python/VariablesPanel";
import { PaneSide, useOpenNote } from "./openInPane";
import { useVoiceReady } from "../voice/api";
import { useAi } from "../ai/api";
import BeeMenu from "../ai/BeeMenu";
import { ResultFrame } from "../ai/ResultView";

/**
 * Whether the note at `path` may be written here: `readOnly` once the vault list says it can't be changed, or while a
 * save the server refused for the level holds (`held`, its sentence) until the vault list read after it is in (collab
 * design §9.3); not for a vault the list doesn't name yet (renamed in another tab, the note moves to the new name before
 * the list read again is in), unless the list isn't in offline (a reload) and the copy keeps the vault. `changes`:
 * Rename and Delete are offered. `needsConnection`: offline, in a vault this device doesn't keep; Write and the writing
 * actions are dimmed, and Write mode isn't ended (what is written stays). A read-only mark on the note (ADR 0147) holds
 * it as `held` does, with whose mark it is, until the mark is cleared. An article its source wrote (mount vaults design
 * §3.3) is held too (`article`), its text the source's alone; she still renames, moves and deletes it.
 */
export function useNoteAccess(path: string | null) {
  const { t } = useTranslation();
  const vaults = useVaults();
  const level = useLevel(path && vaultOf(path));
  const refused = useEditor((s) => s.refused);
  const marked = useFileMarks(path).sentence;
  const source = useSourceType(path);
  const article = source !== null;
  const refusal = path && refused && refused.path === path && vaults.dataUpdatedAt <= refused.at ? refusalSentence(refused.code, vaultOf(path), titleOf(path)) : null;
  // `banner`: what holds it but the article's own sentence, which its bar says (`SharedBanner` shows the rest).
  const banner = marked ?? refusal;
  const drive = !!path && isDrive(vaults.data?.find((v) => v.name === vaultOf(path)));
  const held = marked ?? (source === "zotero" ? t("external.zotero.item.notEdited") : article ? t("wikipedia.article.notEdited") : drive ? t("note.drive.notWritten") : null) ?? refusal;
  const kept = useKeptWritable(path && vaultOf(path));
  const listed = !!path && (vaults.data ? vaults.data.some((v) => v.name === vaultOf(path)) : kept !== null);
  return { held, readOnly: !!held || (listed && !mayChange(level, path!)), changes: !!path && mayChange(level, path) && !marked, needsConnection: useNotKeptHere(path), article, banner };
}

/** A link's note and where in it, as the links of `MarkdownView` carry them (`data-note-path`, `data-note-at`). */
function linkOf(target: EventTarget): { path: string; at?: NoteAt } | null {
  const link = target instanceof Element ? target.closest<HTMLElement>("[data-note-path]") : null;
  if (!link?.dataset.notePath) return null;
  return { path: link.dataset.notePath, at: link.dataset.noteAt ? (JSON.parse(link.dataset.noteAt) as NoteAt) : undefined };
}

const keepsFocus = (target: EventTarget) => target instanceof Element && !!target.closest("[data-keeps-pane-focus]");

/**
 * One pane: the note bar and the note, in `side`'s pane for what is in it (its links, its mode, its editor's guard).
 * With `split`, the split view's pane: its focus marked plainly (workspace spec §3), a pointer down or the focus in it
 * focusing it without starting Write mode, and `children` (the dock and what goes with it) under it when it is focused. From 1280
 * px on (`wide`), Ctrl+Alt+click on a link opens it in the right pane, the split started if need be; Cmd+Option+click on a
 * Mac, where Ctrl+click is the secondary click.
 */
export default function Pane({
  side,
  path,
  split,
  hidden = false,
  wide,
  panel,
  onMove,
  onDelete,
  onSplit,
  onClose,
  onSwap = null,
  children,
}: {
  side: Side;
  path: string;
  split: boolean;
  /** Out of sight below 1280 px, the split's other pane: mounted still, so a writing one keeps its editor and text. */
  hidden?: boolean;
  wide: boolean;
  panel: boolean;
  onMove(path: string): void;
  onDelete(path: string): void;
  /** Split view, in the left pane's note bar from 1280 px on: on while the split is shown. */
  onSplit: { on: boolean; toggle(): void } | null;
  onClose(): void;
  /** Swap panes, in the left pane's note bar while the split is shown. */
  onSwap?: (() => void) | null;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const gone = useGoneWithVaults(path);
  const hiding = useDiscreet((s) => s.hiding);
  const focused = useEditor((s) => s.focused === side);
  const preview = useEditor((s) => previewSide(s) === side);
  // An article's text is the source's: no hand-off is written into it.
  const { readOnly, changes, needsConnection, article } = useNoteAccess(path);
  const offline = useOffline();
  const renaming = useEditor((s) => s.renaming.includes(path));
  const openNote = useOpenNote();

  // A note that can't be changed (any more) is only read, in whichever pane writes it. Not before the vaults are in,
  // whose levels say so: Write would be off for a moment on every note.
  const writing = useEditor((s) => s.panes[side]?.path === path && s.panes[side]!.mode === "write");
  useEffect(() => {
    if (readOnly && writing) useEditor.getState().setPane(side, { path, mode: "read" });
  }, [readOnly, writing, side, path]);

  const openRight = (e: MouseEvent) => {
    if (!wide || !(e.ctrlKey || e.metaKey) || !e.altKey) return;
    const link = linkOf(e.target);
    if (!link) return;
    e.preventDefault();
    e.stopPropagation();
    openNote(link.path, { side: "right", state: link.at });
  };

  // A query note's indicator, in Read mode, where its properties box leaves out `type` and `params` (queries spec G1).
  const shape = useQueryShape(path);
  const writable = changes && !readOnly && !needsConnection && !preview;
  const query = shape?.isQuery && !writing && (
    <QueryIndicator
      path={path}
      params={shape.params}
      onEdit={writable ? startWrite : undefined}
      onEditQuery={writable && shape.blocks > 0 ? () => useEditor.getState().setNoteTool("editQuery") : undefined}
    />
  );

  // Read aloud, in Read mode where voice is offered (voice spec, decision 8): until a second press, the end, another
  // note or Write mode.
  const voice = useVoiceReady("read");
  const [readingPath, setReadingPath] = useState<string | null>(null);
  const reading = readingPath === path && !writing;
  const endReading = useCallback(() => setReadingPath(null), []);
  useEffect(() => setReadingPath(null), [path, writing]);
  const read = () => setReadingPath(path);
  const startReading = () => (voice?.askRead ? askFirst({ provider: "elevenlabs", what: "read", then: read }) : read());
  const readAloud = voice && !writing ? { reading, toggle: () => (reading ? setReadingPath(null) : startReading()) } : null;

  // Zen mode, in Read mode (zen mode spec): the note alone, full screen, through the links it follows; until it is left,
  // Write mode or the pane goes. Full screen is asked for here, by the press: a browser grants it to nothing else.
  const [zenOn, setZen] = useState(false);
  const zen = zenOn && !writing && !gone;
  const zenBox = useRef<HTMLDivElement>(null);
  const leaveZen = useCallback(() => setZen(false), []);
  useEffect(() => {
    if (writing) setZen(false);
  }, [writing]);
  const enterZen = () => {
    setZen(true);
    document.documentElement.requestFullscreen?.().catch(() => {});
  };

  // The note's python blocks that can run, shown in Read mode (Python read mode spec §4).
  const python = useRunAll(path);
  const variables = useVariablesOpen(path);
  // Read from the note's frontmatter, so the button asks the server nothing until it is pressed.
  const handoff = handoffState(useNoteText(path));
  const mayHandOff = changes && !preview && !article && handoffable(path);
  // Where the server offers AI actions the robot becomes the bee, Hand to agent in its menu (AI actions spec §2).
  const ai = useAi().data;
  const handOff = { state: handoff, open: () => openHandoff(path) };
  const dim = split && !focused;
  const content = gone ? (
    // Empty while the hide goes on; reached again later (a bookmark, say), said as a discreet note's 404 is.
    <div className="flex-1 px-[1.375rem] pt-[1.375rem]">{!hiding && <p className="text-text-body">{NO_SUCH_NOTE}</p>}</div>
  ) : (
    <>
      {(changes || split || onSplit || query || python.blocks > 0 || !writing) && (
        <NoteBar
          title={split ? titleOf(path) : null}
          dim={dim}
          preview={preview}
          onRename={changes && !renaming ? () => onMove(path) : null}
          onDelete={changes ? () => onDelete(path) : null}
          split={onSplit}
          onClose={split ? onClose : null}
          onSwap={split ? onSwap : null}
          needsConnection={needsConnection}
          renameNeedsConnection={offline}
          movesNeedConnection={offline && article ? t("external.movesNeedConnection") : null}
          query={query || null}
          runAll={python.blocks > 0 ? { going: python.going, run: () => void runAll(path) } : null}
          runStale={python.stale > 0 ? { going: python.going, run: () => void runOutOfDate(path) } : null}
          readAloud={readAloud}
          zen={writing ? null : enterZen}
          handoff={mayHandOff ? handOff : null}
          bee={mayHandOff && ai ? <BeeMenu path={path} info={ai} handoff={handOff} needsConnection={needsConnection} /> : null}
          variables={python.blocks > 0 ? { open: variables, toggle: () => toggleVariables(path) } : null}
        />
      )}
      {python.blocks > 0 && variables && <VariablesPanel path={path} onClose={() => toggleVariables(path)} />}
      {/* The same element in zen mode or not, only its attributes change: the note keeps where it was read. */}
      <div
        ref={zenBox}
        role={zen ? "dialog" : undefined}
        aria-modal={zen ? "true" : undefined}
        aria-label={zen ? t("shell.zen.label") : undefined}
        tabIndex={zen ? -1 : undefined}
        data-zen={zen ? "" : undefined}
        className={zen ? "fixed inset-0 z-40 flex flex-col bg-bg pb-[calc(3.5rem+max(1rem,env(safe-area-inset-bottom)))] outline-none sm:pb-0" : "contents"}
      >
        <ResultFrame path={path} zen={zen}>
          <NoteView key={path} path={path} panel={panel} dim={dim} clickToWrite={split && !zen} zen={zen} readAloud={reading ? { onEnd: endReading } : null} />
        </ResultFrame>
        {zen && <ZenBar zen={zenBox} readAloud={readAloud} onOutline={() => useEditor.getState().setNoteTool("outline")} onLeave={leaveZen} />}
      </div>
    </>
  );

  // The same element split or not, only its attributes change: the editor in it stays mounted as the split starts or
  // ends (MobileShell). Alone, it lays out as if it weren't there; hidden, it is the other pane below 1280 px.
  const name = t(side === "left" ? "shell.pane.left" : "shell.pane.right");
  return (
    <PaneSide.Provider value={side}>
      <div
        role={split ? "region" : undefined}
        aria-label={split ? (focused ? t("shell.pane.focused", { name }) : name) : undefined}
        aria-current={split && focused ? "true" : undefined}
        aria-keyshortcuts={split ? (side === "left" ? "Control+Alt+ArrowLeft" : "Control+Alt+ArrowRight") : undefined}
        data-pane={split ? side : undefined}
        tabIndex={split ? -1 : undefined}
        hidden={hidden}
        // A pointer down or the keyboard's focus (Tab to a link in it) focuses the pane: what opens next opens there.
        // Not Swap panes, which moves the focus with its note instead.
        onPointerDown={split ? (e) => keepsFocus(e.target) || useEditor.getState().focus(side) : undefined}
        onFocusCapture={split ? (e) => keepsFocus(e.target) || useEditor.getState().focus(side) : undefined}
        onClickCapture={openRight}
        className={
          split
            ? `flex min-w-0 flex-1 basis-0 flex-col border-t-[3px] outline-none ${focused ? "border-t-accent" : "border-t-transparent"} ${side === "right" ? "border-l border-l-line" : ""}`
            : "contents"
        }
      >
        {content}
        {split && focused && children}
      </div>
    </PaneSide.Provider>
  );
}
