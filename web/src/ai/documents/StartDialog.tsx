// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { errorText } from "../../api/error-text";
import { FormError, labelClass, narrowInputClass, primaryButtonClass } from "../../components/form";
import { Sheet } from "../../components/Sheet";
import { formatLocale } from "../../i18n/i18n";
import { askIfUntold } from "../../outside/store";
import { levels, type AiInfo, type AiLevel } from "../api";
import { resolvedText, useResolvedFor } from "../Levels";
import { chipClass } from "../RunParts";
import { documentUrl, maxPages, pdfLevelOf, tokensPerPage, useStartDocument } from "./api";

/**
 * Notes from the PDF at `path` (understanding documents design §3.1): which of its `pages`, at which level, and about how much
 * that is. It starts the job and leads to its page, in place of the viewer.
 */
export default function StartDialog({ path, version, pages, info, onClose }: { path: string; version: string; pages: number; info: AiInfo; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const { resolved } = useResolvedFor(path, true);
  const start = useStartDocument(path, version);
  const [first, setFirst] = useState("1");
  const [last, setLast] = useState(String(Math.min(pages, maxPages)));
  const [level, setLevel] = useState<AiLevel>(pdfLevelOf(info));

  const [from, to] = [Number(first), Number(last)];
  const inside = Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= from && to <= pages;
  const count = inside ? to - from + 1 : 0;
  const why = !inside ? t("ai.documents.badRange", { pages }) : count > maxPages ? t("ai.documents.tooMany", { max: maxPages }) : null;
  const none = resolved && !resolved[level].name ? (resolved[level].reason ?? "") : null;

  const begin = () =>
    start.mutate(
      { first: from, last: to, level },
      {
        onSuccess: (job) => navigate(documentUrl(job), { replace: true }),
        // The notice says it instead of an error.
        onError: (e) => askIfUntold(e, "pdf", begin) && start.reset(),
      },
    );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (why !== null || none !== null || start.isPending) return;
    begin();
  };
  const field = (name: string, label: string, value: string, set: (value: string) => void) => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-${name}`} className={labelClass}>
        {label}
      </label>
      <input id={`${id}-${name}`} type="number" inputMode="numeric" min={1} max={pages} value={value} onChange={(e) => set(e.target.value)} aria-describedby={why === null ? undefined : `${id}-why`} className={narrowInputClass} />
    </div>
  );

  return (
    <Sheet title={t("ai.documents.title")} onClose={onClose}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-text-body">{t("ai.documents.intro")}</p>
        <div className="flex flex-wrap items-end gap-3">
          {field("first", t("ai.documents.first"), first, setFirst)}
          {field("last", t("ai.documents.last"), last, setLast)}
          <span className="pb-3 text-text-body">{t("ai.documents.of", { pages: pages.toLocaleString(formatLocale()) })}</span>
        </div>
        <div className="flex flex-col gap-1.5">
          <div role="group" aria-label={t("ai.documents.level")} className="flex flex-wrap gap-1.5">
            {levels.map((l) => (
              <button key={l} type="button" aria-pressed={l === level} onClick={() => setLevel(l)} className={chipClass(l === level)}>
                {t(`ai.levels.${l}`)}
              </button>
            ))}
          </div>
          {resolved && <p className="text-sm text-text-body">{none ?? resolvedText(t, resolved[level])}</p>}
        </div>
        {why !== null ? (
          <p id={`${id}-why`} role="status" className="text-sm text-text">
            {why}
          </p>
        ) : (
          <p role="status" className="text-sm text-text-body">
            {t("ai.documents.estimate", { pages: t("attachments.lightbox.pages", { count, n: count.toLocaleString(formatLocale()) }), tokens: (count * tokensPerPage).toLocaleString(formatLocale()) })} {t("ai.documents.goesOn")}
          </p>
        )}
        {start.isError && <FormError>{errorText(start.error)}</FormError>}
        <button type="submit" disabled={why !== null || none !== null || start.isPending} className={primaryButtonClass}>
          {t("ai.documents.start")}
        </button>
      </form>
    </Sheet>
  );
}
