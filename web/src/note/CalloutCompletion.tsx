// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useMemo, useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { calloutQuery, completeCallout, rankCallouts, recentCallouts, rememberCallout, type CalloutOption, type CalloutQuery } from "./calloutCompletion";
import { calloutIcon, calloutName } from "./calloutIcons";
import { apply } from "./textEdit";

const keepFocus = (e: SyntheticEvent) => e.preventDefault();

/**
 * The callout types to pick after `> [!`: follows the caret, and answers the list to show (where the link list shows)
 * and the keys the textarea hands it first. The same types as Callout ▾, found by name or alias, the recently used first.
 */
export function useCalloutCompletion(textarea: RefObject<HTMLTextAreaElement | null>, onChange: (value: string) => void) {
  const { t } = useTranslation();
  const [at, setAt] = useState<CalloutQuery | null>(null);
  const [active, setActive] = useState(0);
  // Escape closes the list for this `[!`; a new one opens it again.
  const [dismissed, setDismissed] = useState<number | null>(null);
  // The recent types are read as the query changes, so a pick is at the top the next time.
  const options = useMemo(() => (at ? rankCallouts(at.query, recentCallouts()) : []), [at]);
  const open = !!at && at.start !== dismissed && options.length > 0;

  /** Called on every change of text or caret. */
  const follow = useCallback(() => {
    const area = textarea.current;
    if (!area) return;
    const next = area.selectionStart === area.selectionEnd ? calloutQuery(area.value, area.selectionStart) : null;
    setAt((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    setActive(0);
  }, [textarea]);

  const pick = (option: CalloutOption) => {
    const area = textarea.current;
    if (!area || !at) return;
    apply(area, completeCallout(area.value, area.selectionStart, at, option.type), onChange);
    rememberCallout(option.type);
    setAt(null);
  };

  /** True when the key was the list's. */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || !open) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setActive((i) => (i + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
    else if (e.key === "Enter" || e.key === "Tab") pick(options[active]);
    else if (e.key === "Escape") setDismissed(at.start);
    else return false;
    e.preventDefault();
    return true;
  };

  const list = open && (
    <ul id="callout-completion" role="listbox" aria-label={t("note.calloutCompletion.label")} className="mx-2 mb-1.5 max-h-[40vh] flex-none overflow-y-auto rounded-[12px] border border-line bg-surface-2 p-1 shadow-lg">
      {options.map((option, i) => {
        const Icon = calloutIcon(option.type);
        return (
          <li
            key={option.type}
            id={`callout-option-${i}`}
            role="option"
            aria-selected={i === active}
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={() => pick(option)}
            className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-[8px] px-3 py-1 ${i === active ? "bg-accent/15" : ""}`}
          >
            <Icon size={18} aria-hidden className="flex-none text-muted" />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[0.9375rem] text-text">{calloutName(option.type)}</span>
              {option.aliases.length > 0 && <span className="truncate font-mono text-[0.6875rem] text-dim">{option.aliases.join(", ")}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );

  const textareaProps = open ? { "aria-controls": "callout-completion", "aria-activedescendant": `callout-option-${active}` } : null;

  return { list, follow, onKeyDown, textareaProps };
}
