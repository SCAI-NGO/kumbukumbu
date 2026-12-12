// SPDX-License-Identifier: AGPL-3.0-or-later
// Read mode's quiet buttons (read view actions spec): a heading's section and link to copy, a table to copy or edit.
import { Brackets, Check, Copy, Funnel, Pencil, X, type LucideIcon } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Menu } from "../components/Menu";
import { readCsvDelimiter } from "./blocks/csv";
import { lineStart } from "./clickToSource";
import { sectionLink, sectionText, tableCopy } from "./readActions";

/**
 * What the buttons work on: the note as shown (`content`, its lines as the view's `data-line`), its own link (`[[Plan]]`,
 * null where its name can't be one; asked at the press), and `onEdit` where the note may be written: Write mode with the block editor open at
 * `offset`, the block's line at `y` on screen. Only the note shown provides it: an embedded note, History and the console
 * show no buttons.
 */
export type ReadActions = { content: string; noteLink(): string | null; onEdit?(offset: number, y: number): void };

export const ReadActionsContext = createContext<ReadActions | null>(null);
export const useReadActions = () => useContext(ReadActionsContext);

/** How long a copy button shows its check. */
const DONE_MS = 1_500;

/** A copy's outcome at the button itself (Chris, 2026-12-04): a check for a moment, no toast, said to a screen reader. */
export function useCopyResult() {
  const { t } = useTranslation();
  const [result, setResult] = useState<{ ok: boolean; n: number } | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), DONE_MS);
    return () => clearTimeout(timer);
  }, [result]);
  const n = useRef(0);
  const copy = async (text: string | null) => {
    let ok = text !== null;
    try {
      if (ok) await navigator.clipboard.writeText(text!);
    } catch {
      ok = false;
    }
    setResult({ ok, n: ++n.current });
  };
  const icon = (idle: LucideIcon) => (result ? (result.ok ? Check : X) : idle);
  const said = (
    <span aria-live="polite" className="sr-only">
      {result && (result.ok ? t("common.copied") : t("note.readActions.copyFailed"))}
    </span>
  );
  return { copy: (text: string | null) => void copy(text), icon, said, done: result?.ok === true };
}

/**
 * Hidden until the row is hovered (the `group/actions` around it) or a button has the focus; on a touch screen always
 * there, dimmed. Hidden, not taken away: the text never moves.
 */
export const quietActions =
  "opacity-0 transition-opacity group-hover/actions:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-60 [@media(hover:none)]:focus-within:opacity-100";
const buttonClass = "flex size-8 items-center justify-center rounded-[8px] hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent";

function IconButton({ label, icon: Icon, done = false, pressed, onClick }: { label: string; icon: LucideIcon; done?: boolean; pressed?: boolean; onClick(): void }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick} className={`${buttonClass} ${done ? "text-accent-text" : "text-muted"}`}>
      <Icon size={16} strokeWidth={1.9} aria-hidden />
    </button>
  );
}

/**
 * Classes a heading takes where it has its buttons: room for them at its right, which it keeps whether they show or not.
 * On a phone the buttons sit in a row above it instead (Chris, 2026-12-12): its text keeps the whole width.
 */
export const headingRoom = "group/actions relative pr-[4.5rem] max-sm:flex max-sm:flex-col max-sm:pr-0";

/** A heading's buttons, at the right of its row, on a phone above it: Copy section (its subsections with it) and Copy link to it. */
export function HeadingActions({ line, name }: { line: number; name: string }) {
  const { t } = useTranslation();
  const actions = useReadActions()!;
  const section = useCopyResult();
  const link = useCopyResult();
  const noteLink = actions.noteLink();
  return (
    <span
      className={`absolute top-1/2 right-0 flex -translate-y-1/2 gap-0.5 font-sans normal-case tracking-normal max-sm:static max-sm:order-first max-sm:translate-y-0 max-sm:self-end ${quietActions}`}
    >
      <IconButton label={t("note.readActions.copySection", { name })} icon={section.icon(Copy)} done={section.done} onClick={() => section.copy(sectionText(actions.content, line))} />
      {noteLink && (
        <IconButton
          label={t("note.readActions.copyLink", { name })}
          icon={link.icon(Brackets)}
          done={link.done}
          onClick={() => link.copy(sectionLink(actions.content, line, actions.noteLink() ?? noteLink))}
        />
      )}
      {section.said}
      {link.said}
    </span>
  );
}

/** A table's filter row (ViewTable): whether it shows, whether a filter is set, and the press that shows or hides it. */
export type TableFilter = { open: boolean; active: boolean; toggle(): void };

/** A table's buttons, beside its top right corner, on a phone above it: Filter, Copy (as Markdown or CSV) and Edit. */
export function TableActions({ line, filter }: { line: number; filter?: TableFilter }) {
  const { t } = useTranslation();
  const actions = useReadActions()!;
  const copied = useCopyResult();
  const table = () => tableCopy(actions.content, line);
  const at = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={at}
      className={`absolute top-0 left-full ml-1 flex gap-0.5 max-sm:static max-sm:order-first max-sm:ml-0 max-sm:self-end ${filter?.active ? "" : quietActions}`}
    >
      {filter && (
        <button
          type="button"
          aria-label={t("note.tableView.filterRows")}
          title={t("note.tableView.filterRows")}
          aria-pressed={filter.open}
          onClick={filter.toggle}
          className={`${buttonClass} ${filter.active || filter.open ? "text-accent-text" : "text-muted"}`}
        >
          <Funnel size={16} strokeWidth={1.9} aria-hidden />
        </button>
      )}
      <Menu
        label={t("note.readActions.copyTable")}
        title={t("note.readActions.copyTable")}
        placement="below"
        className={`${buttonClass} ${copied.done ? "text-accent-text" : "text-muted"}`}
        items={[
          { label: t("note.readActions.copyMarkdown"), icon: Copy, onSelect: () => copied.copy(table()?.markdown ?? null) },
          { label: t("note.readActions.copyCsv"), icon: Copy, onSelect: () => copied.copy(table()?.csv(readCsvDelimiter()) ?? null) },
        ]}
      >
        {(() => {
          const Icon = copied.icon(Copy);
          return <Icon size={16} strokeWidth={1.9} aria-hidden />;
        })()}
      </Menu>
      {actions.onEdit && (
        <IconButton
          label={t("note.readActions.editTable")}
          icon={Pencil}
          onClick={() => actions.onEdit!(lineStart(actions.content, line), at.current?.getBoundingClientRect().top ?? 0)}
        />
      )}
      {copied.said}
    </div>
  );
}

/**
 * The table's frame where it has its buttons: room for them at its right, kept whether they show or not, as a heading's;
 * on a phone they sit in a row above its top right corner, and the table keeps the whole width.
 */
export function TableFrame({ line, filter, children }: { line: number | undefined; filter?: TableFilter; children: ReactNode }) {
  const actions = useReadActions();
  if (!actions || line === undefined) return <div className="overflow-x-auto">{children}</div>;
  return (
    <div className={`group/actions ${filter ? "pr-[6.875rem]" : "pr-[4.75rem]"} max-sm:pr-0`}>
      <div className="relative w-fit max-w-full max-sm:flex max-sm:flex-col">
        <div className="overflow-x-auto">{children}</div>
        <TableActions line={line} filter={filter} />
      </div>
    </div>
  );
}
