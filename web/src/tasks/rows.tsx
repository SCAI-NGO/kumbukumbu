// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import type { NoteAt } from "../api/paths";
import type { DataItem } from "../components/list/items";
import { vaultBar } from "../calendar/agenda";
import { dayAndMonth } from "../calendar/dates";
import TaskCheckbox from "../calendar/TaskCheckbox";
import { i18n } from "../i18n/i18n";
import type { TaskGroup, TaskItem } from "./api";

/** The groups in the order a list shows them (tasks design §5). */
export const TASK_GROUPS: TaskGroup[] = ["overdue", "today", "week", "later", "noDate"];

export const groupHeading = (group: TaskGroup) => i18n.t(`tasks.groups.${group}`);

/** "Plan · Work / Projects · due 8 Dec · high priority · repeats every week": where it stands and what its line says. */
export function taskMeta(task: TaskItem): string {
  const folders = task.path.split("/").slice(1, -1);
  const parts = [task.note, folders.join(" / ")];
  if (task.due) parts.push(i18n.t("tasks.meta.due", { day: dayAndMonth(task.due) }));
  if (task.scheduled) parts.push(i18n.t("tasks.meta.scheduled", { day: dayAndMonth(task.scheduled) }));
  if (task.start) parts.push(i18n.t("tasks.meta.starts", { day: dayAndMonth(task.start) }));
  if (task.priority !== "none") parts.push(i18n.t(`tasks.meta.priority.${task.priority}`));
  if (task.recurrence) parts.push(i18n.t("tasks.meta.repeats", { rule: task.recurrence }));
  return parts.join(" · ");
}

/** A stable id for a task: where it stands and what it says. */
export const taskId = (task: TaskItem) => `${task.path}:${task.line}:${task.text}`;

/**
 * A task as a row: its box where she may tick it, its vault's bar, its title leading to its line in the note. With
 * `foldNoDate`, the tasks without a date go into the list's folded end (the largest group, tasks design §5).
 */
export function taskItem(
  task: TaskItem,
  { href, tick, foldNoDate, lead }: { href(path: string): string; tick(task: TaskItem): void; foldNoDate: boolean; lead?: ReactNode },
): DataItem {
  return {
    id: taskId(task),
    title: task.title,
    href: { to: href(task.path), replace: true, state: { line: task.line } satisfies NoteAt },
    lead: (
      <>
        {task.canWrite && <TaskCheckbox closed={false} title={task.title} onChange={() => tick(task)} />}
        {lead}
        <span aria-hidden data-vault-bar className={`h-8 w-1 flex-none rounded-full ${vaultBar(task.vault)}`} />
      </>
    ),
    meta: taskMeta(task),
    tags: task.tags,
    searchText: `${task.vault} ${task.note}`,
    group: task.group === "noDate" && foldNoDate ? undefined : groupHeading(task.group),
    archived: task.group === "noDate" && foldNoDate,
  };
}
