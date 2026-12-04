// SPDX-License-Identifier: AGPL-3.0-or-later
import { lazy, Suspense, useEffect, useId, useRef, useState, type ComponentType, type KeyboardEvent, type RefObject } from "react";
import { LoadBoundary, page } from "../../components/AppError";
import { LeaveDialog } from "../../components/shownOnce";
import { primaryButtonClass, secondaryButtonClass } from "../../components/form";
import WindowFrame from "../../windows/WindowFrame";
import { apply } from "../textEdit";
import { blockText, withPrefix, type Block } from "./blockAt";
import { formulaEditor } from "./FormulaEditor";
import FormulaPopover from "./FormulaPopover";
import TableEditor from "./TableEditor";

// CodeMirror comes with the python block editor, when one is opened: Write mode loads without it.
const PythonEditor = lazy(() => import("../../python/PythonEditor"));

/**
 * What an editor plugs in with (spec §3.1): the block's text, and its new text as it changes, null while it is unchanged;
 * the note's title and path, for a file the editor saves.
 */
export type BlockEditorProps = {
  text: string;
  name?: string;
  path?: string;
  /** The note as the editor opened, and where the block starts in it: for what a table's formulas read of the note. */
  note?: string;
  start?: number;
  onChange(next: string | null): void;
};

export type BlockKind = "table" | "formula" | "python";

/** The editor of a block found at the caret. */
export const kindOf = (block: Pick<Block, "kind">): BlockKind => (block.kind === "table" || block.kind === "python" ? block.kind : "formula");

/** Where the editor writes: a block found at the caret, or the selection for a new one; an inline formula's `kind` opens a popover. */
export type Target = Pick<Block, "start" | "end" | "prefix"> & Partial<Pick<Block, "kind">>;

/** What a new block needs around it in the note, such as the blank lines around a table (spec §4.3). */
export type Around = { before: string; after: string };

const titles: Record<BlockKind, string> = { table: "Table", formula: "Formula", python: "Python" };
// What the overlay's sentences call the block.
const nouns: Record<BlockKind, string> = { table: "table", formula: "formula", python: "Python block" };

/**
 * A block editor over the textarea (spec §3): the window's robust look without an address, Cancel and Done (also
 * Ctrl/⌘+Enter), and the one question before a change is thrown away. Done writes the editor's text in place of the
 * block as typing would, so one undo takes it back; it writes only what it opened, unchanged in the textarea meanwhile.
 * `onClose` gets where the caret goes: the block's end after Done, where it was otherwise. A new block is written with
 * what it needs `around` it.
 */
function BlockOverlay({
  textarea,
  kind,
  target,
  around,
  editor: Editor,
  name,
  path,
  onChange,
  onClose,
}: {
  textarea: HTMLTextAreaElement;
  kind: BlockKind;
  target: Target;
  around?: Around;
  editor: ComponentType<BlockEditorProps>;
  name?: string;
  path?: string;
  onChange(value: string): void;
  onClose(caret: [number, number]): void;
}) {
  const { start, end, prefix } = target;
  const [opened] = useState(() => ({ note: textarea.value, source: textarea.value.slice(start, end), caret: [textarea.selectionStart, textarea.selectionEnd] as [number, number] }));
  const [text] = useState(() => blockText(textarea.value, target));
  const [next, setNext] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [changed, setChanged] = useState(false);
  const questionId = useId();

  const cancel = () => (next === null ? onClose(opened.caret) : setAsking(true));
  const done = () => {
    if (next === null) return onClose([end, end]);
    // A modal can't let the textarea change under it; one comparison makes sure.
    if (textarea.value.slice(start, end) !== opened.source) return setChanged(true);
    const written = withPrefix(around ? around.before + next + around.after : next, prefix);
    const at = start + withPrefix((around?.before ?? "") + next, prefix).length;
    apply(textarea, { start, end, text: written, selStart: at, selEnd: at }, onChange);
    onClose([at, at]);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    e.preventDefault();
    done();
  };

  return (
    <WindowFrame kind={kind === "table" ? "navigated" : "light"} robust title={titles[kind]} onClose={cancel}>
      <div onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col">
        {/* An editor's chunk that didn't load (one an update replaced) says so here, Cancel still there. */}
        <LoadBoundary
          fallback={
            <div role="alert" className="m-4 flex flex-wrap items-center gap-3 rounded-[12px] border border-line bg-surface-2 px-3.5 py-2 text-sm text-text">
              <p className="min-w-0 flex-1">This didn't load. Kumbu² may have been updated meanwhile. Reloading usually helps.</p>
              <button type="button" onClick={page.reload} className={`${secondaryButtonClass} w-auto`}>
                Reload
              </button>
            </div>
          }
        >
          <Suspense>
            <Editor text={text} name={name} path={path} note={opened.note} start={start} onChange={setNext} />
          </Suspense>
        </LoadBoundary>
        {changed && (
          <p role="alert" className="mx-4 mb-2 rounded-[12px] border border-line bg-surface-2 px-3.5 py-2 text-sm text-text">
            This {nouns[kind]} changed in the note meanwhile, so it isn't written. Cancel, and open it again.
          </p>
        )}
        <div className="flex flex-none justify-end gap-3 border-t border-line px-4 py-3">
          <button type="button" onClick={cancel} className={secondaryButtonClass}>
            Cancel
          </button>
          <button type="button" onClick={done} className={`${primaryButtonClass} w-auto`}>
            Done
          </button>
        </div>
      </div>
      {asking && (
        <LeaveDialog
          id={questionId}
          title={`Discard your changes to this ${nouns[kind]}?`}
          stayLabel="Keep editing"
          leaveLabel="Discard"
          onStay={() => setAsking(false)}
          onLeave={() => onClose(opened.caret)}
        />
      )}
    </WindowFrame>
  );
}

/**
 * The block editor of a textarea (of the note `name`): `edit` opens it on a block, `overlay` is what to render. Once it has closed the
 * focus is back in the textarea, the caret where the overlay said: after the dialog's own focus return, which goes to
 * whatever opened it.
 */
export function useBlockEditor(textarea: RefObject<HTMLTextAreaElement | null>, onChange: (value: string) => void, name?: string, path?: string) {
  const [open, setOpen] = useState<{ kind: BlockKind; target: Target; editor: ComponentType<BlockEditorProps>; around?: Around; then?: () => void } | null>(null);
  const back = useRef<[number, number] | null>(null);
  useEffect(() => {
    const area = textarea.current;
    const caret = back.current;
    if (open || !area || !caret) return;
    back.current = null;
    area.focus({ preventScroll: true });
    area.setSelectionRange(...caret);
  }, [open, textarea]);

  const area = textarea.current;
  const close = (caret: [number, number]) => {
    back.current = caret;
    setOpen(null);
    open?.then?.();
  };
  const overlay =
    open && area ? (
      open.kind === "formula" && open.target.kind === "math-inline" ? (
        <FormulaPopover textarea={area} target={open.target} onChange={onChange} onClose={close} />
      ) : (
        <BlockOverlay textarea={area} kind={open.kind} target={open.target} around={open.around} editor={open.editor} name={name} path={path} onChange={onChange} onClose={close} />
      )
    ) : null;
  /** `then` runs once the editor has closed, after Done or Cancel. */
  const edit = (kind: BlockKind, target: Target, around?: Around, then?: () => void) =>
    setOpen({ kind, target, around, then, editor: kind === "table" ? TableEditor : kind === "python" ? PythonEditor : formulaEditor(target) });
  return { edit, editing: open !== null, overlay };
}
