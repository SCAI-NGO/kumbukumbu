// SPDX-License-Identifier: AGPL-3.0-or-later
import { X } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { noteUrl, vaultOf } from "../api/paths";
import { FormError, primaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { useOffline } from "../offline/mode";
import { useUpdateAllArticles } from "./api";
import Outcomes, { sentence, shown } from "./Outcomes";

/**
 * Update all articles (mount vaults design §6): Wikipedia is asked for what changed in each article of `folder` (a
 * vault's top, `/Work`, for the whole vault, named by the vault's name; a folder by its path), once she says so, and the outcome of each shows: updated, up to date, or
 * why not (Wikipedia asking us to wait among them). Nothing updates by itself.
 */
export default function UpdateAll({ folder, onClose }: { folder: string; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const offline = useOffline();
  const update = useUpdateAllArticles(folder);
  const outcomeList = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (update.data?.length) outcomeList.current?.focus();
  }, [update.data]);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet flex max-h-dvh w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <header className="flex items-start gap-3">
          <h2 id={`${id}-title`} className="min-w-0 flex-1 text-[1.375rem] font-bold break-words text-text">
            {t("wikipedia.update.title")}
          </h2>
          <button type="button" aria-label={t("common.close")} onClick={onClose} className="flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent">
            <X size={20} aria-hidden />
          </button>
        </header>
        <p className="text-text-body">{t("wikipedia.update.lead", { vault: folder === `/${vaultOf(folder)}` ? vaultOf(folder) : folder })}</p>
        {offline && (
          <p role="status" className="text-text-body">
            {t("offline.needsConnection")}
          </p>
        )}
        {update.isError && <FormError>{sentence(update.error)}</FormError>}
        {/* Always there, so a screen reader hears the outcomes as they come. */}
        <div role="status">
          {update.data?.length === 0 && <p className="text-text-body">{t("wikipedia.update.none")}</p>}
          {!!update.data?.length && (
            <Outcomes
              ref={outcomeList}
              label={t("wikipedia.update.outcomes")}
              items={update.data.map((outcome) => ({
                key: outcome.input,
                title: shown(outcome.input),
                text:
                  outcome.refusal ??
                  (outcome.unchanged || !outcome.path ? (
                    t("wikipedia.update.current")
                  ) : (
                    <Link to={noteUrl(outcome.path)} onClick={onClose} className="text-kind-source underline underline-offset-2">
                      {t("wikipedia.update.updated")}
                    </Link>
                  )),
              }))}
            />
          )}
        </div>
        <button type="button" data-autofocus disabled={offline || update.isPending} onClick={() => update.mutate()} className={primaryButtonClass}>
          {update.isPending ? t("wikipedia.update.updating") : t("wikipedia.update.submit")}
        </button>
      </div>
    </div>
  );
}
