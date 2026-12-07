// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { secondaryButtonClass } from "../components/form";
import { formatLocale } from "../i18n/i18n";
import { isMarkdown } from "./planUpload";

const choiceButtonClass = `${secondaryButtonClass} flex-1`;

/**
 * The files whose notes (or images and PDFs) exist already, before any of them is written: replace all, skip all, or
 * replace the ones ticked. `onDecide` gets the paths to replace.
 */
export default function ConflictList({ paths, waiting, onDecide }: { paths: string[]; waiting: number; onDecide(replace: Set<string>): void }) {
  const { t } = useTranslation();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const toggle = (path: string) =>
    setTicked((s) => {
      const next = new Set(s);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const notes = paths.every(isMarkdown);
  const number = (n: number) => ({ count: n, n: n.toLocaleString(formatLocale()) });

  return (
    <fieldset className="flex min-h-0 flex-col gap-2.5">
      <legend className="text-[1.0625rem] font-bold text-text">{t(notes ? "upload.conflicts.notesExist" : "upload.conflicts.filesExist", number(paths.length))}</legend>
      <p className="text-sm text-text-body">{t(notes ? "upload.conflicts.notesHint" : "upload.conflicts.filesHint")}</p>
      {waiting > 0 && <p className="text-sm text-text-body">{t("upload.conflicts.waiting", number(waiting))}</p>}
      <ul className="flex max-h-60 flex-col overflow-y-auto rounded-[10px] border border-line">
        {paths.map((path) => (
          <li key={path} className="border-b border-line last:border-b-0">
            <label className="flex min-h-11 items-center gap-3 px-3 py-1.5 text-text">
              <input type="checkbox" aria-label={t("upload.conflicts.replace", { path })} checked={ticked.has(path)} onChange={() => toggle(path)} className="size-5 flex-none accent-accent" />
              <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem]">{path}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => onDecide(new Set(paths))} className={choiceButtonClass}>
          {t("upload.conflicts.replaceAll")}
        </button>
        <button type="button" data-autofocus onClick={() => onDecide(new Set())} className={choiceButtonClass}>
          {t("upload.conflicts.skipAll")}
        </button>
      </div>
      <button
        type="button"
        disabled={ticked.size === 0}
        onClick={() => onDecide(ticked)}
        className="min-h-11 rounded-[10px] bg-accent px-4 font-medium text-on-accent disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {t("upload.conflicts.replaceSelected", { n: ticked.size.toLocaleString(formatLocale()) })}
      </button>
    </fieldset>
  );
}
