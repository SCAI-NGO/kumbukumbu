// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronDown, ChevronRight, ChevronUp, X } from "lucide-react";
import { useId, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { useVisualViewport } from "../hooks/useVisualViewport";
import { useEditor } from "../state/editor";
import type { Heading } from "./outline";

/**
 * The note's headings, indented by level, a button each that jumps to it; `current` marks the one at that line, `folded`
 * the lines of those whose section is folded in Read mode.
 */
export function OutlineList({ headings, current, folded, onJump }: { headings: Heading[]; current?: number; folded?: ReadonlySet<number>; onJump(line: number): void }) {
  const { t } = useTranslation();
  if (headings.length === 0) return <p className="px-[1.125rem] pb-2 text-text-body">{t("note.outline.empty")}</p>;
  const top = Math.min(...headings.map((h) => h.level));
  return (
    <ul className="min-h-0 overflow-y-auto px-2">
      {headings.map((h) => (
        <li key={h.line} style={{ paddingLeft: (h.level - top) * 16 }}>
          <button
            type="button"
            aria-current={h.line === current ? "location" : undefined}
            aria-label={folded?.has(h.line) ? `${h.text} (${t("note.fold.folded")})` : undefined}
            onClick={() => onJump(h.line)}
            className={`flex min-h-11 w-full items-center rounded-[8px] px-2.5 text-left focus-visible:outline-2 focus-visible:outline-accent ${
              h.level === top ? "font-semibold" : ""
            } ${h.line === current ? "bg-accent/15 text-accent-text" : h.level === top ? "text-text" : "text-text-body"}`}
          >
            <span className="min-w-0 flex-1 truncate">{h.text}</span>
            {folded?.has(h.line) && (
              <span className="flex flex-none items-center text-dim">
                <ChevronRight size={14} aria-hidden />
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The note's headings as a sheet from the bottom; a tap jumps to one. */
export function OutlineSheet({ headings, onJump, onClose }: { headings: Heading[]; onJump(line: number): void; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center bg-black/55 sm:items-center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet flex max-h-[80dvh] w-full max-w-md flex-col rounded-t-[16px] border border-line bg-surface pb-[max(16px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <div className="flex flex-none items-center gap-2 py-2 pr-2 pl-[1.125rem]">
          <h2 id={`${id}-title`} tabIndex={-1} data-autofocus className="flex-1 text-[1.25rem] font-bold text-text focus:outline-none">
            {t("note.outline.title")}
          </h2>
          <button
            type="button"
            aria-label={t("note.outline.close")}
            onClick={onClose}
            className="flex size-11 items-center justify-center rounded-[10px] text-text-body focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X size={22} aria-hidden />
          </button>
        </div>
        <OutlineList headings={headings} onJump={onJump} />
      </div>
    </div>
  );
}

const iconButton =
  "flex size-11 flex-none items-center justify-center rounded-[10px] text-text-body disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Find in the note (Read mode), in place of the dock and above the on-screen keyboard: the matches are marked in
 * the note, Enter and the arrows go to the next and previous one, Escape or × ends it.
 */
export function FindBar() {
  const { t } = useTranslation();
  const { find, setFind, setNoteTool } = useEditor();
  const keyboard = useVisualViewport();
  const close = () => {
    // The dock comes back in this bar's place; the focus goes to the menu find was opened from.
    flushSync(() => {
      setNoteTool(null);
      setFind({ query: "", index: 0, count: 0 });
    });
    document.querySelector<HTMLElement>("[data-note-actions] button")?.focus();
  };
  const step = (by: number) => find.count && setFind({ index: (find.index + by + find.count) % find.count });
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") step(e.shiftKey ? -1 : 1);
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault();
  };
  const status = !find.query ? "" : find.count === 0 ? t("note.find.noMatches") : t("note.find.position", { index: find.index + 1, total: find.count });

  return (
    <div
      role="search"
      aria-label={t("note.find.label")}
      style={keyboard > 0 ? { paddingBottom: keyboard + 8 } : undefined}
      className="flex flex-none items-center gap-1 border-t border-line bg-surface px-2 pt-2 pb-[max(18px,env(safe-area-inset-bottom))]"
    >
      <input
        type="search"
        aria-label={t("note.find.label")}
        autoFocus
        value={find.query}
        onChange={(e) => setFind({ query: e.target.value, index: 0 })}
        onKeyDown={onKeyDown}
        placeholder={t("note.find.label")}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="next"
        className="h-11 min-w-0 flex-1 rounded-full border border-line bg-bg px-4 text-[max(1rem,16px)] text-text outline-none placeholder:text-muted focus:border-accent [&::-webkit-search-cancel-button]:hidden"
      />
      <span role="status" className="min-w-[4.5rem] flex-none text-center font-mono text-[0.75rem] text-muted">
        {status}
      </span>
      <button type="button" aria-label={t("note.find.previous")} disabled={!find.count} onClick={() => step(-1)} className={iconButton}>
        <ChevronUp size={20} aria-hidden />
      </button>
      <button type="button" aria-label={t("note.find.next")} disabled={!find.count} onClick={() => step(1)} className={iconButton}>
        <ChevronDown size={20} aria-hidden />
      </button>
      <button type="button" aria-label={t("note.find.close")} onClick={close} className={`${secondaryButtonClass} flex size-11 items-center justify-center px-0`}>
        <X size={20} aria-hidden />
      </button>
    </div>
  );
}
