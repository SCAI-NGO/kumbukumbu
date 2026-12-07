// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { primaryButtonClass } from "../../components/form";
import { mediaQueryHook } from "../../hooks/mediaQuery";
import { useDialog } from "../../hooks/useDialog";
import { caretOf } from "../caretOf";
import { apply } from "../textEdit";
import { blockText, withPrefix } from "./blockAt";
import type { Target } from "./BlockOverlay";
import { FormulaBody, isNew } from "./FormulaEditor";
import { outcome } from "./formulaValue";
import { loadMathLive } from "./mathLive";
import type { SourceArea } from "../sourceArea";

const useWide = mediaQueryHook("(min-width: 40rem)");

/** Between the caret's line and the popover, and between the popover and the window's edge. */
const GAP = 4;
const MARGIN = 8;

/**
 * An inline formula's editor (block editors spec §5.3): a popover at the formula, below the caret's line or above it
 * where there is no room, and below `sm` a short sheet at the bottom, above MathLive's keyboard. Enter is Done (in the
 * field, MathLive's line break; in the text, Shift+Enter is a new line), Escape and a click beside it cancel without
 * asking: a popover's work is a few keystrokes. Done writes as `BlockOverlay` does, the LaTeX only, one undo step.
 */
export default function FormulaPopover({
  textarea,
  target,
  onChange,
  onClose,
}: {
  textarea: SourceArea;
  target: Target;
  onChange(value: string): void;
  onClose(caret: [number, number]): void;
}) {
  const { t } = useTranslation();
  const { start, end, prefix } = target;
  const fresh = isNew(target) ? target : undefined;
  const [opened] = useState(() => ({
    source: textarea.value.slice(start, end),
    caret: [textarea.selectionStart, textarea.selectionEnd] as [number, number],
    at: caretOf(textarea),
  }));
  const [text] = useState(() => (fresh ? fresh.latex : blockText(textarea.value, target)));
  const next = useRef<string | null>(null);
  const [changed, setChanged] = useState(false);
  const wide = useWide();
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const [keyboard, setKeyboard] = useState(0);

  const cancel = () => onClose(opened.caret);
  const done = () => {
    const written = outcome(next.current, fresh);
    if (written === null) return onClose([end, end]);
    if (textarea.value.slice(start, end) !== opened.source) return setChanged(true);
    const text = withPrefix(written, prefix);
    const at = start + text.length;
    apply(textarea, { start, end, text, selStart: at, selEnd: at }, onChange);
    onClose([at, at]);
  };
  const doneNow = useRef(done);
  doneNow.current = done;
  const dialog = useDialog<HTMLDivElement>(cancel);

  // The field's Enter, and the virtual keyboard's return key: MathLive asks before its line break, and is told no.
  useEffect(() => {
    const box = dialog.current!;
    const onBeforeInput = (e: Event) => {
      if ((e as InputEvent).inputType !== "insertLineBreak" || !(e.target instanceof Element) || e.target.localName !== "math-field") return;
      e.preventDefault();
      doneNow.current();
    };
    box.addEventListener("beforeinput", onBeforeInput);
    return () => box.removeEventListener("beforeinput", onBeforeInput);
  }, []);

  useLayoutEffect(() => {
    if (!wide) return setPlace({});
    const box = dialog.current!.getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(opened.at.left - 16, window.innerWidth - box.width - MARGIN));
    const below = opened.at.bottom + GAP;
    // Above, it grows upwards as the LaTeX line opens; it goes there only where it would cross the window's foot below.
    setPlace(below + box.height <= window.innerHeight - MARGIN || opened.at.top - GAP - box.height < MARGIN ? { top: below, left } : { bottom: window.innerHeight - opened.at.top + GAP, left });
  }, [wide]);

  // The sheet stays above MathLive's keyboard while it is up.
  useEffect(() => {
    if (wide) return;
    let gone = false;
    let off = () => {};
    void loadMathLive()
      .then(() => {
        const vk = window.mathVirtualKeyboard;
        if (gone || !vk) return;
        const follow = () => setKeyboard(vk.visible ? vk.boundingRect.height : 0);
        vk.addEventListener("geometrychange", follow);
        off = () => vk.removeEventListener("geometrychange", follow);
      })
      .catch(() => {});
    return () => {
      gone = true;
      off();
    };
  }, [wide]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey || !(e.target instanceof HTMLTextAreaElement)) return;
    e.preventDefault();
    done();
  };

  return (
    <div className="fixed inset-0 z-[55]">
      <div aria-hidden data-popover-backdrop className={`absolute inset-0 ${wide ? "" : "bg-black/35"}`} onClick={cancel} />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t("blocks.formula.label")}
        data-sheet={wide ? undefined : ""}
        onKeyDown={onKeyDown}
        style={wide ? place : { bottom: keyboard }}
        className={`absolute flex flex-col gap-2 border border-line bg-surface p-2 shadow-lg ${
          wide ? "w-[min(440px,100vw-16px)] rounded-[12px]" : "inset-x-0 rounded-t-[16px] border-b-0 px-3 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]"
        }`}
      >
        <FormulaBody
          inline
          text={text}
          onChange={(value) => (next.current = value)}
          actions={
            <button type="button" onClick={done} className={`${primaryButtonClass} min-h-11 w-auto`}>
              {t("common.done")}
            </button>
          }
        />
        {changed && (
          <p role="alert" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
            {t("blocks.formula.changed")}
          </p>
        )}
      </div>
    </div>
  );
}
