// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { NoteAt } from "../api/paths";
import TaskCheckbox from "../calendar/TaskCheckbox";
import { useNoteHref } from "../shell/openInPane";
import { taskDay, useTasks, type TaskItem } from "./api";
import { taskId } from "./rows";
import { useTicking } from "./TasksPage";

/** Whether `tag` is `asked` or nested below it, in any case: `#project` covers `project/kumbu`, as the server's filter. */
export function covers(asked: string, tag: string): boolean {
  const a = asked.replace(/^#/, "").toLowerCase();
  const t = tag.toLowerCase();
  return t === a || t.startsWith(`${a}/`);
}

/** The days of a vault's calendar that hold dated tasks, and ticking them (tasks design §6): one read of the task list. */
export function useDayTasks(vault: string, tag?: string | null) {
  const tasks = useTasks();
  const ticking = useTicking();
  const byDay = new Map<string, TaskItem[]>();
  for (const task of tasks.data?.tasks ?? []) {
    const day = taskDay(task);
    if (!day || task.vault !== vault || !ticking.shown(task) || (tag && !task.tags.some((t) => covers(tag, t)))) continue;
    byDay.set(day, [...(byDay.get(day) ?? []), task]);
  }
  return { byDay, tick: ticking.tick, problem: ticking.problem };
}

export type DayTasksOf = ReturnType<typeof useDayTasks>;

/** A day's tasks under its entries: the box where she may tick one, its title leading to its line. None: nothing. */
export default function DayTasks({ day, of }: { day: string; of?: DayTasksOf }) {
  const { t } = useTranslation();
  const noteHref = useNoteHref();
  const tasks = of?.byDay.get(day);
  if (!tasks?.length) return null;
  return (
    <ul aria-label={t("tasks.day.label")} className="flex flex-col gap-1">
      {tasks.map((task) => (
        <li key={taskId(task)} className="flex min-w-0 items-center gap-1 rounded-[10px] px-1">
          {task.canWrite && <TaskCheckbox closed={false} title={task.title} onChange={() => of!.tick(task)} />}
          <Link
            to={noteHref(task.path)}
            state={{ line: task.line } satisfies NoteAt}
            className="min-w-0 flex-1 break-words py-2 text-[0.9375rem] text-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {task.title}
          </Link>
        </li>
      ))}
    </ul>
  );
}
