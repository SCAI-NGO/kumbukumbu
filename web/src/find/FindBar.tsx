// SPDX-License-Identifier: AGPL-3.0-or-later
import { CaseSensitive, ChevronDown, ChevronUp, Regex, WholeWord, X, type LucideIcon } from "lucide-react";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { topDialog } from "../hooks/useDialog";
import { caretOf } from "../note/caretOf";
import { apply } from "../note/textEdit";
import { PaneSide } from "../shell/openInPane";
import { labelOf } from "../shortcuts/registry";
import { useEditor } from "../state/editor";
import { isFindKey, isReplaceKey } from "./keys";
import { checkReplacement, compile, findAll, replaceAll, replacementOf, type Found } from "./match";
import MatchMarks from "./MatchMarks";
import { isView, type SourceArea } from "../note/sourceArea";

const LIMIT = 10_000;
/** How long typing rests before the count is announced. */
const ANNOUNCE_MS = 300;

export type Toggles = { matchCase: boolean; word: boolean; regex: boolean };
const togglesKey = "kumbu.findToggles";
const off: Toggles = { matchCase: false, word: false, regex: false };

// Remembered per browser, for the bar and the search sheet alike; where storage is blocked, they start off.
export function readToggles(): Toggles {
  try {
    const stored = JSON.parse(localStorage.getItem(togglesKey) ?? "null") as Partial<Toggles> | null;
    return { matchCase: stored?.matchCase === true, word: stored?.word === true, regex: stored?.regex === true };
  } catch {
    return off;
  }
}

export function writeToggles(toggles: Toggles) {
  try {
    localStorage.setItem(togglesKey, JSON.stringify(toggles));
  } catch {
    // Not remembered; they still hold for this visit.
  }
}

/** The first match at `from` or after it, else the first of all (the search wraps). */
const currentOf = (found: Found[], from: number) =>
  Math.max(
    0,
    found.findIndex((m) => m.start >= from),
  );

const toggleClass =
  "flex min-h-11 min-w-11 flex-none items-center justify-center rounded-[10px] text-muted hover:bg-surface-2 hover:text-text aria-pressed:bg-accent/15 aria-pressed:text-accent-text focus-visible:outline-2 focus-visible:outline-accent";
const iconClass =
  "flex min-h-11 min-w-11 flex-none items-center justify-center rounded-[10px] text-text-body hover:bg-surface-2 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";
const fieldClass =
  "h-11 flex-1 rounded-[10px] border border-line bg-bg px-3 font-mono text-[max(1rem,16px)] text-text outline-none placeholder:text-dim focus:border-accent aria-invalid:border-warning [&::-webkit-search-cancel-button]:hidden";
const textButtonClass =
  "min-h-11 flex-none rounded-[10px] border border-line bg-surface-2 px-3 text-sm text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";

export function Toggle({ name, icon: Icon, on, onClick }: { name: string; icon: LucideIcon; on: boolean; onClick(): void }) {
  return (
    <button type="button" aria-label={name} title={name} aria-pressed={on} onClick={onClick} className={toggleClass}>
      <Icon size={19} strokeWidth={1.9} aria-hidden />
    </button>
  );
}

/**
 * Find and replace in the note being written (find and replace spec, the find bar): above the textarea, every match
 * marked behind its text, the current one its selection. Replace and Replace all go in as typing would, so Ctrl+Z
 * takes each back. The keys stay with the bar while it is open: Ctrl+F and Ctrl+H again come back to the find field.
 */
export default function FindBar({
  area,
  value,
  onChange,
  replace,
  onClose,
}: {
  area: SourceArea;
  value: string;
  onChange(value: string): void;
  replace: boolean;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const side = useContext(PaneSide) ?? "left";
  const bar = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [toggles, setToggles] = useState(readToggles);
  const [find, setFind] = useState(() => {
    const picked = area.value.slice(area.selectionStart, area.selectionEnd);
    if (!picked || picked.includes("\n")) return "";
    return toggles.regex ? picked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : picked;
  });
  const [replacing, setReplacing] = useState(replace);
  const [replacement, setReplacement] = useState("");
  // Where the search starts: the caret as the bar opened, then the match stepped to or replaced.
  const [from, setFrom] = useState(() => area.selectionStart);
  const [replaced, setReplaced] = useState<number | null>(null);

  const compiled = useMemo(() => (find ? compile(find, { ignoreCase: !toggles.matchCase, word: toggles.word, regex: toggles.regex }) : null), [find, toggles]);
  const pattern = compiled instanceof RegExp ? compiled : null;
  const error = compiled && !(compiled instanceof RegExp) ? compiled.error : null;
  const replacementError = toggles.regex ? checkReplacement(replacement) : null;
  const found = useMemo(() => (pattern ? findAll(value, pattern, LIMIT) : []), [value, pattern]);
  const current = currentOf(found, from);
  const status = !find || error ? "" : found.length === 0 ? t("find.bar.noMatches") : t(found.length === LIMIT ? "find.bar.atOfMore" : "find.bar.atOf", { at: current + 1, total: found.length });
  const canReplace = !!pattern && !replacementError && found.length > 0;

  // The live region says the count once typing rests, not on every keystroke.
  const [announced, setAnnounced] = useState("");
  const said = replaced === null ? status : t("find.bar.replaced", { count: replaced, status });
  useEffect(() => {
    const timer = setTimeout(() => setAnnounced(said), ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [said]);

  /** The match as the textarea's selection, scrolled into view; the focus stays where it is. */
  const show = (m: Found) => {
    area.setSelectionRange(m.start, m.end);
    const caret = caretOf(area);
    const box = area.getBoundingClientRect();
    if (caret.top < box.top || caret.bottom > box.bottom) area.scrollTop += caret.top - box.top - area.clientHeight / 2;
  };

  // CodeMirror marks the matches itself, as they change; the bar's closing takes them away.
  useLayoutEffect(() => {
    if (isView(area)) area.mark(found, current);
  }, [area, found, current]);
  useEffect(() => () => void (isView(area) && area.isConnected && area.mark([], -1)), [area]);

  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  // A new find or toggle: the first match from where the search starts. An edit of the text leaves the selection alone.
  useEffect(() => {
    if (!pattern) return;
    const all = findAll(area.value, pattern, LIMIT);
    if (all.length) show(all[currentOf(all, from)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pattern]);

  const step = (by: 1 | -1) => {
    if (!pattern) return;
    const all = findAll(area.value, pattern, LIMIT);
    if (!all.length) return;
    const at = all[currentOf(all, from)];
    let next: Found;
    if (area.selectionStart === at.start && area.selectionEnd === at.end) next = all[(all.indexOf(at) + by + all.length) % all.length];
    else {
      // The caret has left the current match (a click, typing): on from the caret, the first at or after it or the last before it.
      const caret = area.selectionStart;
      next = by === 1 ? all[currentOf(all, caret)] : (all.findLast((m) => m.start < caret) ?? all[all.length - 1]);
    }
    setFrom(next.start);
    show(next);
  };

  /** An edit that leaves the focus where it was: `apply` takes it into the textarea. */
  const edit = (start: number, end: number, text: string) => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    apply(area, { start, end, text, selStart: start + text.length, selEnd: start + text.length }, onChange);
    back?.focus({ preventScroll: true });
  };

  const replaceOne = () => {
    if (!pattern || replacementError) return;
    const all = findAll(area.value, pattern, LIMIT);
    if (!all.length) return;
    const m = all[currentOf(all, from)];
    const text = replacementOf(area.value, m, pattern, replacement, toggles.regex);
    edit(m.start, m.end, text);
    const after = m.start + text.length;
    setFrom(after);
    setReplaced(null);
    const rest = findAll(area.value, pattern, LIMIT);
    if (rest.length) show(rest[currentOf(rest, after)]);
  };

  // One edit from the first match to the end of the last, so that one Ctrl+Z takes it all back.
  const replaceEvery = () => {
    if (!pattern || replacementError) return;
    const before = area.value;
    const result = replaceAll(before, pattern, replacement, toggles.regex);
    if (!result.count) return;
    edit(result.first, result.last, result.text.slice(result.first, result.text.length - (before.length - result.last)));
    setReplaced(result.count);
  };

  const close = () => {
    area.focus({ preventScroll: true });
    onClose();
  };

  const setToggle = (key: keyof Toggles) => {
    const next = { ...toggles, [key]: !toggles[key] };
    setToggles(next);
    setReplaced(null);
    writeToggles(next);
  };

  // While the bar is open: Ctrl+F (and Ctrl+H, which brings the replace row) come back to the find field; F3 steps from
  // the bar or the text, and Esc in the text closes the bar (unless a list there took it).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Not for the other pane (in Read mode there, Ctrl+F is the browser's), nor for a key taken already.
      if (e.defaultPrevented || topDialog() || useEditor.getState().focused !== side) return;
      if (e.key === "F3" && !e.ctrlKey && !e.metaKey && !e.altKey && (area.contains(e.target as Node) || bar.current?.contains(e.target as Node))) {
        e.preventDefault();
        step(e.shiftKey ? -1 : 1);
        return;
      }
      if (e.key === "Escape" && area.contains(e.target as Node)) {
        e.preventDefault();
        close();
        return;
      }
      const toReplace = isReplaceKey(e);
      if (!toReplace && !isFindKey(e)) return;
      e.preventDefault();
      if (toReplace) setReplacing(true);
      field.current?.focus();
      field.current?.select();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "Enter" && e.target === field.current) step(e.shiftKey ? -1 : 1);
    else if (e.key === "Enter" && (e.target as HTMLElement).id === `${id}-replace` && !e.shiftKey) replaceOne();
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={bar}
      role="search"
      aria-label={t("find.bar.label")}
      onKeyDown={onKeyDown}
      className="@container flex flex-none flex-col gap-1 border-b border-line bg-surface px-2 py-1.5"
    >
      {/* Narrow (a phone, a split pane): the find field on a row of its own, the buttons on the next. */}
      <div className="flex flex-wrap items-center gap-1 @xl:flex-nowrap">
        <label htmlFor={`${id}-find`} className="sr-only">
          {t("find.bar.find")}
        </label>
        <input
          ref={field}
          id={`${id}-find`}
          type="search"
          value={find}
          onChange={(e) => {
            setFind(e.target.value);
            setReplaced(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          aria-keyshortcuts="Enter Shift+Enter F3 Shift+F3"
          placeholder={t("find.bar.find")}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          className={`${fieldClass} min-w-0 basis-full @xl:basis-0`}
        />
        <span data-testid="find-count" aria-hidden className="min-w-0 flex-1 truncate text-center font-mono text-[0.75rem] text-muted @xl:min-w-[5.5rem] @xl:flex-none">
          {status}
        </span>
        <span role="status" aria-label={t("find.bar.matches")} className="sr-only">
          {announced}
        </span>
        <button
          type="button"
          aria-label={t("find.bar.previous")}
          title={t("find.bar.withKeys", { name: t("find.bar.previous"), keys: labelOf("find-previous") })}
          disabled={!found.length}
          onClick={() => step(-1)}
          className={iconClass}
        >
          <ChevronUp size={20} aria-hidden />
        </button>
        <button
          type="button"
          aria-label={t("find.bar.next")}
          title={t("find.bar.withKeys", { name: t("find.bar.next"), keys: labelOf("find-next") })}
          disabled={!found.length}
          onClick={() => step(1)}
          className={iconClass}
        >
          <ChevronDown size={20} aria-hidden />
        </button>
        <Toggle name={t("find.bar.matchCase")} icon={CaseSensitive} on={toggles.matchCase} onClick={() => setToggle("matchCase")} />
        <Toggle name={t("find.bar.wholeWord")} icon={WholeWord} on={toggles.word} onClick={() => setToggle("word")} />
        <Toggle name={t("find.bar.regex")} icon={Regex} on={toggles.regex} onClick={() => setToggle("regex")} />
        <button type="button" aria-label={t("find.bar.close")} title={t("find.bar.withKeys", { name: t("find.bar.close"), keys: "Esc" })} onClick={close} className={`${iconClass} ml-auto`}>
          <X size={20} aria-hidden />
        </button>
      </div>
      {error && (
        <p id={`${id}-error`} className="px-1 text-sm text-warning">
          {error}
        </p>
      )}
      {replacing && (
        <div className="flex flex-wrap items-center gap-1">
          <label htmlFor={`${id}-replace`} className="sr-only">
            {t("find.bar.replaceWith")}
          </label>
          <input
            id={`${id}-replace`}
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            aria-invalid={replacementError ? true : undefined}
            aria-describedby={replacementError ? `${id}-replace-error` : undefined}
            placeholder={t("find.bar.replaceWith")}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={`${fieldClass} min-w-40`}
          />
          <button type="button" disabled={!canReplace} onClick={replaceOne} className={textButtonClass}>
            {t("find.bar.replace")}
          </button>
          <button type="button" disabled={!canReplace} onClick={replaceEvery} className={textButtonClass}>
            {t("find.bar.replaceAll")}
          </button>
        </div>
      )}
      {replacing && replacementError && (
        <p id={`${id}-replace-error`} className="px-1 text-sm text-warning">
          {replacementError}
        </p>
      )}
      {/* Behind the textarea, in its box: the editor holds both in one positioned frame. */}
      {!isView(area) && area.parentElement && createPortal(<MatchMarks area={area} text={value} found={found} current={current} />, area.parentElement)}
    </div>
  );
}
