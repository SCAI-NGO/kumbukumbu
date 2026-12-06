// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import { Table } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatLocale } from "../i18n/i18n";
import { defaultTexts } from "./params";

const actionClass = "min-h-9 rounded-[8px] border border-line px-3 font-medium text-text focus-visible:outline-2 focus-visible:outline-accent";

/**
 * The query note's indicator (G1): "Query · 5 parameters" in the window bar ("Query" on a phone), opening the parameter
 * schema in words, with Edit in Write; with Q5, how many notes embed it. The properties box hides `type` and `params`
 * in Read mode, so this is where they are read. Edit in Write (`onEdit`) and Edit query… (`onEditQuery`, the dialog of
 * spec 5.5 on its first block) only where the note may be written.
 */
export default function QueryInfo(props: { params: readonly QueryParam[]; compact?: boolean; usedIn?: number | null; onEdit?(): void; onEditQuery?(): void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const id = useId();
  const { params } = props;
  const label = !props.compact && params.length > 0 ? t("queries.info.withParams", { count: params.length, n: params.length.toLocaleString(formatLocale()) }) : t("queries.info.query");
  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line px-2.5 text-[0.8125rem] text-text-body focus-visible:outline-2 focus-visible:outline-accent"
      >
        <Table size={14} aria-hidden className="text-accent" />
        {label}
      </button>
      {open && (
        <div id={id} role="region" aria-label={t("queries.info.region")} onKeyDown={(e) => e.key === "Escape" && setOpen(false)} className="absolute right-0 z-[40] mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-[12px] border border-line bg-surface-2 p-3 text-sm shadow-lg">
          {params.length === 0 ? (
            <p className="text-muted">{t("queries.info.none")}</p>
          ) : (
            <dl className="flex flex-col gap-2.5">
              {params.map((p) => {
                const fallback = defaultTexts(p);
                const facts = [
                  p.type,
                  p.required ? t("queries.info.required") : fallback !== null ? t("queries.info.default", { value: fallback.join(", ") || t("queries.info.empty") }) : t("queries.info.optional"),
                  p.options.length > 0 && t("queries.info.oneOf", { options: p.options.join(", ") }),
                ].filter(Boolean);
                return (
                  <div key={p.name}>
                    <dt className="font-mono text-[0.8125rem] text-text">{p.name}</dt>
                    <dd className="text-[0.8125rem] text-muted">{facts.join(" · ")}</dd>
                    {p.description !== null && <dd className="text-[0.8125rem] text-text-body">{p.description}</dd>}
                  </div>
                );
              })}
            </dl>
          )}
          {props.usedIn != null && <p className="mt-2.5 text-[0.8125rem] text-muted">{t("queries.info.usedIn", { count: props.usedIn, n: props.usedIn.toLocaleString(formatLocale()) })}</p>}
          {(props.onEdit || props.onEditQuery) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {props.onEditQuery && (
                <button type="button" onClick={props.onEditQuery} className={actionClass}>
                  {t("queries.info.editQuery")}
                </button>
              )}
              {props.onEdit && (
                <button type="button" onClick={props.onEdit} className={actionClass}>
                  {t("queries.info.editInWrite")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
