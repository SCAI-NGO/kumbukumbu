// SPDX-License-Identifier: AGPL-3.0-or-later
import { Pencil, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { crumbOf, titleOf } from "../api/paths";
import { useTagNotes, useTags, type TagLine } from "../api/tags";
import { secondaryButtonClass } from "../components/form";
import NoteMark from "../external/NoteMark";

const SHOWN = 30;

/** The search's tag filter as a chip above the results; × takes it away. */
export function TagFilterChip({ tag, onClear }: { tag: string; onClear(): void }) {
  const { t } = useTranslation();
  return (
    <div className="mb-3 flex">
      <button
        type="button"
        aria-label={t("search.tags.removeFilter", { tag })}
        onClick={onClear}
        className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-accent bg-surface-2 pr-3 pl-3.5 font-mono text-[0.875rem] text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="truncate">#{tag}</span>
        <X size={16} strokeWidth={2} aria-hidden className="flex-none" />
      </button>
    </div>
  );
}

/**
 * The tags of the user's vaults with their counts, most notes first; with `prefix` (a `#res` being typed) only those
 * that start with it. Tapping one sets the search's tag filter; the pencil beside it renames it.
 */
export function TagList({ prefix = "", onPick, onRename }: { prefix?: string; onPick(tag: string): void; onRename(tag: string): void }) {
  const { t } = useTranslation();
  const tags = useTags();
  const [all, setAll] = useState(false);
  if (!tags.data) return null;
  const lower = prefix.toLowerCase();
  // The tag typed in full comes first, then those nested below it or longer.
  const matching = tags.data
    .filter((line) => line.tag.toLowerCase().startsWith(lower))
    .sort((a, b) => Number(b.tag.toLowerCase() === lower) - Number(a.tag.toLowerCase() === lower));
  if (matching.length === 0) return prefix ? <p className="text-sm text-text-body">{t("search.tags.noneStarts", { prefix })}</p> : null;
  const shown = all ? matching : matching.slice(0, SHOWN);
  return (
    <section aria-label={t("search.tags.title")} className="mt-5 flex flex-col gap-2">
      <h3 className="text-[0.9375rem] font-bold text-text">{t("search.tags.title")}</h3>
      <ul className="flex flex-wrap gap-2">
        {shown.map((line) => (
          <li key={line.tag} className="flex items-center rounded-full border border-line bg-surface">
            <button
              type="button"
              onClick={() => onPick(line.tag)}
              className="flex min-h-11 items-center gap-1.5 rounded-l-full pr-1.5 pl-3.5 font-mono text-[0.875rem] text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
            >
              #{line.tag}
              <span className="text-[0.75rem] text-muted">{line.count}</span>
            </button>
            <button
              type="button"
              aria-label={t("tags.rename.action", { tag: line.tag })}
              title={t("tags.rename.action", { tag: line.tag })}
              onClick={() => onRename(line.tag)}
              className="flex size-11 items-center justify-center rounded-r-full border-l border-line text-muted focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Pencil size={15} strokeWidth={1.9} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {matching.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="min-h-11 self-start rounded-[10px] px-1 text-sm text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
          {t("search.tags.all", { count: matching.length })}
        </button>
      )}
    </section>
  );
}

/** The notes that carry a tag, each with the first line where it stands; tapping one opens it there. Rename tag… above them. */
export function TaggedNotes({ tag, onOpen, onRename }: { tag: string; onOpen(path: string, line: number): void; onRename(): void }) {
  const { t } = useTranslation();
  const lines = useTagNotes(tag);
  if (lines.isError) return <p role="alert" className="text-text-body">{errorText(lines.error)}</p>;
  if (!lines.data) return <p className="text-sm text-muted">{t("search.tags.looking", { tag })}</p>;
  const notes = new Map<string, TagLine>();
  for (const l of lines.data) if (!notes.has(l.path)) notes.set(l.path, l);
  return (
    <>
      <button type="button" onClick={onRename} className={`${secondaryButtonClass} mb-3 flex items-center gap-2`}>
        <Pencil size={16} strokeWidth={1.9} aria-hidden />
        {t("tags.rename.button")}
      </button>
      <ul aria-label={t("search.tags.notesTagged", { tag })} className="flex flex-col gap-2">
        {[...notes.values()].map((l) => (
          <li key={l.path}>
            <button
              type="button"
              data-opens-note
              onClick={() => onOpen(l.path, Number(l.line))}
              className="flex min-h-11 w-full flex-col gap-1 rounded-[12px] border border-line bg-surface px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="flex items-center gap-1.5">
                <span className="truncate font-medium text-text">{titleOf(l.path)}</span>
                <NoteMark path={l.path} />
              </span>
              <span className="truncate font-mono text-[0.75rem] text-dim">{crumbOf(l.path)}</span>
              <span className="line-clamp-2 text-[0.875rem] text-text-body">{l.text.trim()}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** How many notes a tag listing holds, for the sheet's header; null until it is in. */
export function useTaggedCount(tag: string | null) {
  const lines = useTagNotes(tag);
  return lines.data ? new Set(lines.data.map((l) => l.path)).size : null;
}
