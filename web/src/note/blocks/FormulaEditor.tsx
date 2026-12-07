// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useId, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { MathfieldElement } from "mathlive";
import { useTranslation } from "react-i18next";
import { labelClass } from "../../components/form";
import type { BlockEditorProps, Target } from "./BlockOverlay";
import { formulaValue, outcome, type NewFormula } from "./formulaValue";
import { loadMathLive } from "./mathLive";

/** A target Insert formula made, rather than one found at the caret. */
export const isNew = (target: Target): target is NewFormula => "wrap" in target;

const textClass = "w-full resize-none rounded-[10px] border border-line bg-bg px-3 py-2 font-mono text-[max(1rem,16px)] leading-[1.5] text-text-body caret-accent focus:border-accent focus:outline-none";

/**
 * MathLive's field over the LaTeX as text (spec §5.2), the text the truth: it opens verbatim, the field is loaded from
 * it without a word back, only the user's input in the field writes the field's LaTeX into the text, and typing in the
 * text sets the field. Without MathLive (it couldn't load) the text is all there is. `inline` is the popover's: the
 * field one line high, the text behind a toggle, `actions` beside it.
 */
export function FormulaBody({ text, onChange, inline = false, actions }: BlockEditorProps & { inline?: boolean; actions?: ReactNode }) {
  const { t } = useTranslation();
  const report = useRef(onChange);
  report.current = onChange;
  const [value] = useState(() => formulaValue(text, (next) => report.current(next)));
  const host = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLTextAreaElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [showText, setShowText] = useState(!inline);
  const textId = useId();

  useEffect(() => {
    let gone = false;
    let made: MathfieldElement | null = null;
    loadMathLive()
      .then((Mathfield) => {
        if (gone || !host.current) return;
        const mf = new Mathfield();
        made = mf;
        mf.setValue(value.text, { silenceNotifications: true });
        mf.className = `block w-full rounded-[10px] border border-line bg-bg px-3 text-text ${inline ? "py-1.5 text-[1.375rem]" : "py-4 text-[2rem]"}`;
        mf.addEventListener("input", () => {
          const latex = mf.getValue();
          value.fromField(latex);
          if (source.current) source.current.value = latex;
        });
        host.current.append(mf);
        // Only now: MathLive throws on its keybindings while the field isn't in the document.
        // Escape is Cancel here; MathLive's own LaTeX mode would only stand in for the text below.
        mf.keybindings = mf.keybindings.filter((k) => !k.key.includes("[Escape]"));
        field.current = mf;
        // Into the field, unless the user went for the text meanwhile.
        if (!(document.activeElement instanceof HTMLTextAreaElement && host.current.closest("[role=dialog]")?.contains(document.activeElement))) mf.focus();
      })
      // A field that didn't load, or didn't start, leaves the text, and says so.
      .catch(() => {
        if (gone) return;
        made?.remove();
        made = null;
        setFailed(true);
        setShowText(true);
      });
    return () => {
      gone = true;
      made?.remove();
      field.current = null;
    };
  }, []);

  const textInput = (
    <textarea
      id={textId}
      ref={source}
      aria-label={inline ? "LaTeX" : undefined}
      rows={inline ? 1 : 4}
      defaultValue={value.text}
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      onChange={(e) => {
        value.fromText(e.target.value);
        field.current?.setValue(e.target.value, { silenceNotifications: true });
      }}
      className={`${textClass} ${inline ? "" : "min-h-24 flex-1"}`}
    />
  );

  return (
    <div className={`flex min-h-0 flex-col gap-2 ${inline ? "" : "flex-1 px-4 py-3"}`}>
      <div ref={host} />
      {failed && <p className="text-sm text-muted">{t("blocks.formula.visualFailed")}</p>}
      {inline ? (
        <>
          {showText && textInput}
          <div className="flex items-center gap-2">
            {!failed && (
              <button
                type="button"
                aria-pressed={showText}
                onClick={() => setShowText((s) => !s)}
                className={`min-h-11 rounded-[10px] px-3 font-mono text-sm text-text focus-visible:outline-2 focus-visible:outline-accent ${showText ? "bg-accent/15" : "bg-surface-2"}`}
              >
                LaTeX
              </button>
            )}
            <span className="flex-1" />
            {actions}
          </div>
        </>
      ) : (
        <>
          <label htmlFor={textId} className={`${labelClass} mt-2`}>
            LaTeX
          </label>
          {textInput}
        </>
      )}
    </div>
  );
}

/** The overlay's formula editor, for a display (`$$…$$`). */
export function FormulaEditor(props: BlockEditorProps) {
  return <FormulaBody {...props} />;
}

/**
 * The overlay's editor for `target`: a found display's LaTeX as it is, or a new one's (spec §5.4), whose text is its
 * fences around the LaTeX, nothing while that is empty. A selection taken as its LaTeX is written even unchanged.
 */
export function formulaEditor(target: Target): ComponentType<BlockEditorProps> {
  if (!isNew(target)) return FormulaEditor;
  return function NewFormulaEditor({ onChange }: BlockEditorProps) {
    useEffect(() => onChange(outcome(null, target)), []);
    return <FormulaBody text={target.latex} onChange={(next) => onChange(outcome(next, target))} />;
  };
}
