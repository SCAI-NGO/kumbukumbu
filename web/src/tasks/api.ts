// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, call } from "../api/client";
import { vaultOf } from "../api/paths";

// Tasks' JSON, as `TasksApi` answers it. Kept here until the generated schema has it.

export type TaskGroup = "overdue" | "today" | "week" | "later" | "noDate";
export type TaskPriority = "highest" | "high" | "medium" | "none" | "low" | "lowest";

/**
 * An open task (tasks design §6): `line` 1-based; `status` the character between its brackets; `text` what follows them as
 * written, which a tick sends back; `title` that text without its dates, priority and recurrence; `note` its note's name;
 * dates as `2026-12-08`; `group` on the person's today; `canWrite` whether she may tick it.
 */
export type TaskItem = {
  path: string;
  vault: string;
  note: string;
  line: number;
  status: string;
  text: string;
  title: string;
  due: string | null;
  scheduled: string | null;
  start: string | null;
  priority: TaskPriority;
  recurrence: string | null;
  tags: string[];
  group: TaskGroup;
  canWrite: boolean;
};

/** The open tasks of every vault the session shows, sorted within their groups; `today` the person's day in her zone. */
export type TasksView = { tasks: TaskItem[]; today: string };

type Init = { params: { path?: { vault: string }; query?: Record<string, string> }; body?: unknown };
type Answer<T> = Promise<{ data?: T; error?: unknown; response: Response }>;
const untyped = api as unknown as { GET<T>(url: string, init: Init): Answer<T>; POST<T>(url: string, init: Init): Answer<T> };

/** Every open task the session shows; the page narrows them to a vault and tags itself, so it is asked for whole. */
export function useTasks(enabled = true) {
  return useQuery({
    queryKey: ["tasks"],
    queryFn: () => call(untyped.GET<TasksView>("/api/tasks", { params: {} })),
    retry: false,
    enabled,
  });
}

/** A task's day for the calendar and What's on: its due date, else its scheduled date, else its start date. */
export const taskDay = (task: TaskItem) => task.due ?? task.scheduled ?? task.start;

/**
 * Sets a task's status: `x` ticks it, the status it had undoes the tick. Only that character of that line is written, and
 * only while the line still holds the task as listed. The lists that show tasks, and the note, are asked again after it.
 */
export function useTick() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ task, status }: { task: TaskItem; status: string }) =>
      call(
        untyped.POST<{ path: string; version: string }>("/api/vaults/{vault}/tasks/tick", {
          params: { path: { vault: vaultOf(task.path) } },
          body: { path: task.path, line: task.line, text: task.text, status },
        }),
      ),
    onSettled: (_data, _error, { task }) => {
      for (const queryKey of [["tasks"], ["calendar"], ["note", task.path]]) void queryClient.invalidateQueries({ queryKey });
    },
  });
}
