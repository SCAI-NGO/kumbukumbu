// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { errorText } from "../api/error-text";
import { dayHeading } from "../calendar/dates";
import { FormError } from "../components/form";
import ListView, { filterChipClass } from "../components/list/ListView";
import { showToast } from "../components/Toast";
import { useDiscreet } from "../discreet/state";
import NeedsConnection from "../offline/NeedsConnection";
import { useNoteHref } from "../shell/openInPane";
import { useTasks, useTick, type TaskItem } from "./api";
import { groupHeading, taskId, taskItem } from "./rows";

/** Ticks a task, says so with Undo, and hides it until the list is read again: the list holds open tasks only. */
export function useTicking() {
  const { t } = useTranslation();
  const tick = useTick();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const hide = (task: TaskItem, hidden: boolean) =>
    setTicked((s) => {
      const next = new Set(s);
      if (hidden) next.add(taskId(task));
      else next.delete(taskId(task));
      return next;
    });
  const run = (task: TaskItem) => {
    setProblem(null);
    hide(task, true);
    tick.mutate(
      { task, status: "x" },
      {
        onSuccess: () =>
          showToast(t("tasks.page.ticked", { title: task.title }), [
            {
              label: t("common.undo"),
              run: async () => {
                await tick.mutateAsync({ task: { ...task, status: "x" }, status: task.status });
                hide(task, false);
              },
            },
          ]),
        onError: (err) => {
          hide(task, false);
          setProblem(errorText(err));
        },
      },
    );
  };
  return { tick: run, shown: (task: TaskItem) => !ticked.has(taskId(task)), problem };
}

/**
 * `/me/tasks`, a tab of the Me window (tasks design §6): the open tasks of every vault the session shows, read from the
 * notes' `- [ ]` lines. Grouped Overdue, Today, Next 7 days and Later, each by priority, then date; the tasks without a date
 * folded at the end. The vaults as chips above (`?vault=` chooses one, as a vault's own Tasks opens it), the tags as the
 * list's chips. ☐ ticks a task: only that line's `[ ]` becomes `[x]`, as Read mode's box writes it.
 */
export default function TasksPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // Hiding the discreet vaults drops what was answered before: its tasks may lie in one hidden now.
  useEffect(
    () =>
      useDiscreet.subscribe((s, previous) => {
        const hidden =
          (previous.revealed && !s.revealed) || [...previous.names].some((name) => !s.names.has(name)) || [...s.gone].some((name) => !previous.gone.has(name));
        if (hidden) void queryClient.resetQueries({ queryKey: ["tasks"] });
      }),
    [queryClient],
  );
  const tasks = useTasks();
  return (
    <NeedsConnection sentence={t("tasks.page.needsConnection")}>
      {tasks.isPending && <p className="text-sm text-muted">{t("tasks.page.loading")}</p>}
      {tasks.isError && <p className="text-text">{errorText(tasks.error)}</p>}
      {tasks.data && <Tasks tasks={tasks.data.tasks} today={tasks.data.today} />}
    </NeedsConnection>
  );
}

function Tasks({ tasks, today }: { tasks: TaskItem[]; today: string }) {
  const { t } = useTranslation();
  const noteHref = useNoteHref();
  const [params, setParams] = useSearchParams();
  const ticking = useTicking();
  const vaults = [...new Set(tasks.map((task) => task.vault))];
  const asked = params.get("vault");
  const vault = asked && vaults.includes(asked) ? asked : null;
  const choose = (name: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (name) next.set("vault", name);
        else next.delete("vault");
        return next;
      },
      { replace: true },
    );

  const shown = tasks.filter((task) => ticking.shown(task) && (!vault || task.vault === vault));
  const items = shown.map((task) => taskItem(task, { href: noteHref, tick: ticking.tick, foldNoDate: true }));
  const overdue = groupHeading("overdue");
  // `w-full`: under the window's flex column with auto margins a list without a width shrinks to nothing (#495).
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      {ticking.problem && <FormError>{ticking.problem}</FormError>}
      {vaults.length > 1 && (
        <div role="group" aria-label={t("tasks.page.vaults")} className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={!vault} onClick={() => choose(null)} className={filterChipClass}>
            {t("tasks.page.allVaults")}
          </button>
          {vaults.map((name) => (
            <button key={name} type="button" aria-pressed={vault === name} onClick={() => choose(vault === name ? null : name)} className={filterChipClass}>
              {name}
            </button>
          ))}
        </div>
      )}
      <ListView
        title={t("tasks.page.title")}
        things={t("tasks.page.things")}
        items={items}
        empty={vault ? t("tasks.page.emptyVault", { vault }) : t("tasks.page.empty")}
        groupHeading={(group) => (group === overdue ? <span className="text-danger">{group}</span> : group)}
        history={(folded) => t("tasks.page.noDate", { count: folded.length })}
        action={<span className="text-[0.875rem] text-text-body">{dayHeading(today)}</span>}
      />
    </div>
  );
}
