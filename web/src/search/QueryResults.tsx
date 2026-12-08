// SPDX-License-Identifier: AGPL-3.0-or-later
import { Table2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { crumbOf } from "../api/paths";
import { formatLocale, i18n } from "../i18n/i18n";
import { useQueryList } from "../queries/queryList";

/** A query's parameters in words: "asks for month", "asks for a, b and c"; null when it asks for nothing. */
export function asksFor(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  return i18n.t("search.queries.asksFor", { names: new Intl.ListFormat(formatLocale(), { type: "conjunction" }).format(names) });
}

/**
 * Search's Queries filter (5.7, Q1): the queries of the vaults searched, as `query ls` lists them, each with the first
 * sentence of its prose and what it asks for; the words typed narrow them by title, sentence or path.
 */
export default function QueryResults({ vaults, text, onOpen }: { vaults: readonly string[]; text: string; onOpen(path: string): void }) {
  const { t } = useTranslation();
  const listed = useQueryList(vaults);
  if (listed === null) return <p className="text-sm text-muted">{t("search.queries.looking")}</p>;
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = listed.filter((q) => words.every((w) => [q.title, q.sentence ?? "", q.path].some((f) => f.toLowerCase().includes(w))));
  if (shown.length === 0) return <p className="text-text-body">{t("search.queries.none")}</p>;
  return (
    <ul aria-label={t("search.queries.label")} className="flex flex-col gap-2">
      {shown.map((q) => {
        const asks = asksFor(q.params.map((p) => p.name));
        return (
          <li key={q.path}>
            <button
              type="button"
              data-opens-note
              onClick={() => onOpen(q.path)}
              className="flex min-h-11 w-full flex-col gap-0.5 rounded-[12px] border border-line bg-surface px-4 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="flex items-center gap-1.5 truncate font-medium text-text">
                <Table2 size={15} strokeWidth={1.8} aria-hidden className="flex-none text-muted" />
                {q.title}
              </span>
              <span className="truncate font-mono text-[0.75rem] text-dim">{crumbOf(q.path)}</span>
              {q.sentence && <span className="line-clamp-2 text-[0.875rem] text-text-body">{q.sentence}</span>}
              {asks && <span className="text-[0.75rem] text-muted">{asks}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
