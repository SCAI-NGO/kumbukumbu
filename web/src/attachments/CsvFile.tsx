// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { FileAt } from "../api/paths";
import { formatLocale } from "../i18n/i18n";
import { notOnDevice, OPENS_ONLINE } from "../offline/source";
import { MAX_ROWS, previewCsv } from "./csvPreview";
import { useFileText } from "./TextFile";

const delimiterWords = { ";": "semicolons", ",": "commas", "\t": "tabs" } as const;

const toggleClass =
  "min-h-11 rounded-[8px] px-3 text-[0.875rem] text-[#d9d6cf] aria-pressed:bg-[#3a3a40] aria-pressed:text-[#eceae4] focus-visible:outline-2 focus-visible:outline-[#f0a848]";

/**
 * A CSV or TSV file as a read-only table, or as its plain text: a look into it, no editing. The cells are set as text
 * by React, so markup in a cell stays text. A file that isn't UTF-8 text shows `fallback`. `path` is below `vault`.
 */
export default function CsvFile({ vault, path, at = {}, name, fallback }: { vault: string; path: string; at?: FileAt; name: string; fallback: ReactNode }) {
  const { t } = useTranslation();
  const state = useFileText(vault, path, at);
  const [view, setView] = useState<"table" | "text">("table");
  const text = typeof state === "object" && state ? state.text : null;
  const preview = useMemo(() => (text === null ? null : previewCsv(text, path)), [text, path]);

  if (state === "binary") return <>{fallback}</>;

  // The lightbox pages with the left and right arrows; inside the table they scroll it, as in any scrolled box.
  const keepArrows = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.stopPropagation();
  };

  return (
    <div className="flex h-full w-full flex-col gap-3 overflow-hidden px-3 pt-[4.5rem] pb-[5.5rem]">
      {state === "failed" ? (
        <p role="alert" className="text-[0.875rem] text-[#a09d96]">
          {notOnDevice(`/${vault}/${path}`) ? OPENS_ONLINE : t("attachments.couldntRead")}
        </p>
      ) : state === null ? (
        <p className="text-[0.875rem] text-[#a09d96]">{t("attachments.loading")}</p>
      ) : !preview ? (
        <p className="text-[0.875rem] text-[#a09d96]">{t("attachments.csv.empty")}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div role="group" aria-label={t("attachments.csv.showAs")} className="flex gap-1 rounded-[10px] bg-[#232328] p-1">
              <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")} className={toggleClass}>
                {t("attachments.csv.table")}
              </button>
              <button type="button" aria-pressed={view === "text"} onClick={() => setView("text")} className={toggleClass}>
                {t("attachments.csv.text")}
              </button>
            </div>
            <p className="text-[0.8125rem] text-[#a09d96]">
              {preview.total > MAX_ROWS
                ? t("attachments.csv.firstRows", { max: MAX_ROWS.toLocaleString(formatLocale()), total: preview.total.toLocaleString(formatLocale()) })
                : t("attachments.csv.rows", { count: preview.total, n: preview.total.toLocaleString(formatLocale()) })}
              {` · ${t(`attachments.csv.${delimiterWords[preview.delimiter]}`)}`}
            </p>
          </div>
          {view === "table" ? (
            <div
              role="region"
              aria-label={t("attachments.csv.asTable", { name })}
              tabIndex={0}
              onKeyDown={keepArrows}
              className="min-h-0 flex-1 overflow-auto rounded-[10px] bg-[#1a1a1e] focus-visible:outline-2 focus-visible:outline-[#f0a848]"
            >
              <table aria-label={name} className="border-collapse text-left text-[0.8125rem] text-[#eceae4]">
                <thead className="sticky top-0 bg-[#232328]">
                  <tr>
                    {preview.header.map((cell, i) => (
                      <th key={i} scope="col" className="max-w-[24rem] truncate border-b border-[#3a3a40] px-3 py-2 font-medium whitespace-nowrap" title={cell}>
                        {cell}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row, r) => (
                    <tr key={r} className="even:bg-[#202024]">
                      {row.map((cell, i) => (
                        <td key={i} className="max-w-[24rem] truncate px-3 py-1.5 whitespace-nowrap" title={cell}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <pre
              tabIndex={0}
              aria-label={t("attachments.fileContent")}
              className="min-h-0 flex-1 overflow-auto rounded-[10px] bg-[#1a1a1e] p-3 font-mono text-[0.8125rem] leading-[1.5] whitespace-pre-wrap [overflow-wrap:anywhere] text-[#eceae4]"
            >
              {text}
            </pre>
          )}
        </>
      )}
    </div>
  );
}
