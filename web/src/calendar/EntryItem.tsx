// SPDX-License-Identifier: AGPL-3.0-or-later
import { AlertTriangle, Check, CircleDot, Clock, ListTodo, SquareKanban, StickyNote, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import type { TFunction } from "i18next";
import { useNoteHref } from "../shell/openInPane";
import { useInWindow } from "../windows/context";
import type { EntryKind, EntryState, EntryView } from "./api";
import { cameFromHere, withCameFrom } from "./backLink";
import TaskCheckbox from "./TaskCheckbox";

/** How a state is shown: never by colour alone, always its icon and its word; overdue in the warning colour, calmly. */
const states: Partial<Record<EntryState, { icon: LucideIcon; word: "overdue" | "upcoming" | "ongoing" | "closed"; className: string }>> = {
  overdue: { icon: AlertTriangle, word: "overdue", className: "text-warning" },
  upcoming: { icon: Clock, word: "upcoming", className: "text-muted" },
  ongoing: { icon: CircleDot, word: "ongoing", className: "text-accent-text" },
  done: { icon: Check, word: "closed", className: "text-muted" },
};

/** The state's word and its span: "overdue · 3 weeks", "ongoing · until 15:00"; on its day before its time "today · 14:00". */
const stateText = (t: TFunction, entry: EntryView, word: string) => {
  if (!entry.span || entry.state === "done") return word;
  return t("calendar.entry.stateSpan", { state: entry.beforeTime ? t("calendar.entry.today") : word, span: entry.span });
};

const kinds: Record<EntryKind, { icon: LucideIcon; word: "calendar.toDo" | "calendar.entry.card" | "calendar.entry.note" }> = {
  task: { icon: ListTodo, word: "calendar.toDo" },
  card: { icon: SquareKanban, word: "calendar.entry.card" },
  dated: { icon: StickyNote, word: "calendar.entry.note" },
};

/** What a person who may write can do with an entry: close a to-do at once, open it again, or move it on with Later. */
export interface EntryActions {
  onDone(entry: EntryView): void;
  /** Unticks a closed to-do: it opens again. Without it, a closed to-do shows no box. */
  onReopen?(entry: EntryView): void;
  /** The control beside its box that moves the entry on; without it, a plain Later button that opens nothing. */
  renderLater?: (entry: EntryView) => ReactNode;
}

/** An open to-do has its box, a closed one its ticked box; Later is on every open to-do and on a board card that isn't done. */
export const closable = (entry: EntryView) => entry.kind === "task" && entry.task === "open";
const reopenable = (entry: EntryView) => entry.kind === "task" && entry.task === "closed";
export const movable = (entry: EntryView) => closable(entry) || (entry.kind === "card" && entry.state !== "done" && entry.state !== "past");

/** The entry's state with its icon and word: "overdue · 3 weeks" in the warning colour, "ongoing · until Fri". */
export function StateWord({ entry }: { entry: EntryView }) {
  const { t } = useTranslation();
  const state = states[entry.state];
  if (!state) return null;
  return (
    <span className={`flex items-center gap-1 ${state.className}`}>
      <state.icon aria-hidden size={14} className="flex-none" />
      <span>{stateText(t, entry, t(`calendar.entry.${state.word}`))}</span>
    </span>
  );
}

/**
 * One entry in a calendar list: its time, its title (which opens the note), its state and a mark for its kind. A to-do
 * and a note given a day are told apart at a glance: only a to-do has its box and Later. Without `actions`, read only.
 *
 * The title has the whole width of its column and wraps by words: in a narrow column (a day of the desktop's week) the
 * time stands above it and its box and Later on a line below; where there is room, beside it.
 */
export default function EntryItem({ entry, actions, range }: { entry: EntryView; actions?: EntryActions; range?: string }) {
  const { t } = useTranslation();
  const noteHref = useNoteHref();
  const kind = kinds[entry.kind];
  const done = actions && closable(entry);
  const reopen = reopenable(entry) ? actions?.onReopen : undefined;
  const later = actions && movable(entry);
  const location = useLocation();
  // In What's on's window the note takes the window's place in the history; on the calendar page it is one step on.
  const inWindow = useInWindow();
  return (
    <li className="@container rounded-[10px] bg-surface px-1 py-1">
      <div className="flex flex-wrap items-start gap-x-1 @xs:flex-nowrap">
        <div className="min-w-0 basis-full px-2 pb-2 @xs:order-2 @xs:flex-1 @xs:basis-auto">
          <div className="flex flex-col @xs:flex-row @xs:items-start @xs:gap-2">
            {entry.time && <span className="pt-2 font-mono text-sm text-text-body @xs:flex-none @xs:pt-3.5">{entry.time}</span>}
            <Link
              to={noteHref(entry.path)}
              replace={inWindow}
              state={withCameFrom(undefined, cameFromHere(location))}
              className="block min-h-12 min-w-0 py-3 font-medium break-words text-text hover:underline focus-visible:outline-2 focus-visible:outline-accent @xs:flex-1"
            >
              {entry.title}
            </Link>
          </div>
          <p className="flex flex-wrap items-center gap-x-2 text-sm">
            <span title={t(kind.word)} className="flex-none text-dim">
              <kind.icon aria-hidden size={14} />
              <span className="sr-only">{t(kind.word)}</span>
            </span>
            {range && <span className="text-text-body">{range}</span>}
            <StateWord entry={entry} />
          </p>
        </div>
        {(done || reopen) && (
          <div className="flex-none text-sm @xs:order-1">
            {done ? (
              <TaskCheckbox closed={false} title={entry.title} onChange={() => actions.onDone(entry)} />
            ) : (
              <TaskCheckbox closed title={entry.title} onChange={() => reopen!(entry)} />
            )}
          </div>
        )}
        {later && (
          <div className="ml-auto flex-none @xs:order-3">
            {actions.renderLater ? (
              actions.renderLater(entry)
            ) : (
              <button
                type="button"
                aria-label={t("calendar.laterFor", { title: entry.title })}
                className="flex min-h-12 flex-none items-center rounded-[10px] px-3 text-sm font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
              >
                {t("calendar.later")}
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
