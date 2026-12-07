// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import FormDialog from "../board/FormDialog";
import { narrowInputClass, inputClass, labelClass, FormError } from "../components/form";
import type { NewEntryRequest } from "./api";
import { dayHeading } from "./dates";

/** What the dialog sends: a time and Show early only when given, Until only with a time, Show early only for a to-do. */
export function newEntryOf(day: string, title: string, time: string, until: string, task: boolean, early: string): NewEntryRequest {
  const days = Number.parseInt(early, 10);
  return {
    day,
    title: title.trim(),
    ...(time ? { time } : {}),
    ...(time && until ? { until } : {}),
    task,
    ...(task && days > 0 ? { upcoming: `${days}d` } : {}),
  };
}

/** A day's +: a title and an optional time (with an optional Until), ☐ To do, and for a to-do how early to show it. Nothing more. */
export default function NewEntryDialog({ day, onCancel, onAdd }: { day: string; onCancel(): void; onAdd(entry: NewEntryRequest): Promise<unknown> }) {
  const { t } = useTranslation();
  const id = useId();
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("");
  const [until, setUntil] = useState("");
  const [task, setTask] = useState(false);
  const [early, setEarly] = useState("");
  // "HH:mm" strings compare in clock order.
  const untilBeforeTime = time !== "" && until !== "" && until <= time;
  return (
    <FormDialog
      title={t("calendar.newEntry.title", { day: dayHeading(day) })}
      submitLabel={t("common.add")}
      ready={title.trim() !== "" && !untilBeforeTime}
      onCancel={onCancel}
      onSubmit={() => onAdd(newEntryOf(day, title, time, until, task, early))}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className={labelClass}>
          {t("calendar.newEntry.titleLabel")}
        </label>
        <input id={`${id}-title`} data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" className={inputClass} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-time`} className={labelClass}>
          {t("calendar.time")}
        </label>
        <input id={`${id}-time`} type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputClass} />
      </div>
      {time && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline gap-1.5">
            <label htmlFor={`${id}-until`} className={labelClass}>
              {t("calendar.until")}
            </label>
            <span className="text-sm text-muted">{t("calendar.newEntry.optional")}</span>
          </div>
          <input id={`${id}-until`} type="time" value={until} onChange={(e) => setUntil(e.target.value)} className={inputClass} />
          {untilBeforeTime && <FormError>{t("calendar.newEntry.untilBeforeTime")}</FormError>}
        </div>
      )}
      <label className="flex min-h-12 items-center gap-3 text-text">
        <input type="checkbox" checked={task} onChange={(e) => setTask(e.target.checked)} className="size-5 accent-accent" />
        {t("calendar.toDo")}
      </label>
      {task && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-text">
          <span id={`${id}-early`}>{t("calendar.showEarly")}</span>
          {/* The number and its unit stay together on one line, the field only as wide as a few digits. */}
          <span className="flex flex-none items-center gap-2">
            <input
              type="number"
              min={1}
              inputMode="numeric"
              aria-labelledby={`${id}-early ${id}-before`}
              value={early}
              onChange={(e) => setEarly(e.target.value)}
              className={narrowInputClass}
            />
            <span id={`${id}-before`} className="whitespace-nowrap">
              {t("calendar.daysBefore")}
            </span>
          </span>
        </div>
      )}
    </FormDialog>
  );
}
