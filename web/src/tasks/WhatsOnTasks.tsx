// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import ListView from "../components/list/ListView";
import { FormError } from "../components/form";
import { useNoteHref } from "../shell/openInPane";
import { useTasks } from "./api";
import { groupHeading, taskItem } from "./rows";
import { useTicking } from "./TasksPage";

/**
 * What's on's Tasks (tasks design §6): the dated tasks of every vault that are overdue, today's or within the next 7 days,
 * in a section of their own under the agenda, with a way to all of them. Nothing when there are none.
 */
export default function WhatsOnTasks() {
  const { t } = useTranslation();
  const noteHref = useNoteHref();
  const tasks = useTasks();
  const ticking = useTicking();
  const near = (tasks.data?.tasks ?? []).filter((task) => (task.group === "overdue" || task.group === "today" || task.group === "week") && ticking.shown(task));
  if (near.length === 0 && !ticking.problem) return null;
  const overdue = groupHeading("overdue");
  return (
    <>
      {ticking.problem && <FormError>{ticking.problem}</FormError>}
      <ListView
        title={t("tasks.whatsOn.title")}
        things={t("tasks.page.things")}
        items={near.map((task) => taskItem(task, { href: noteHref, tick: ticking.tick, foldNoDate: false }))}
        empty={t("tasks.page.empty")}
        searchFrom={Number.POSITIVE_INFINITY}
        groupHeading={(group) => (group === overdue ? <span className="text-danger">{group}</span> : group)}
        action={
          <Link to="/me/tasks" replace className="inline-flex min-h-11 items-center rounded-[8px] border border-line px-3 text-[0.875rem] font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
            {t("tasks.whatsOn.all")}
          </Link>
        }
      />
    </>
  );
}
