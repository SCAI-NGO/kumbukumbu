// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { addMarketplace, removeMarketplace, useMarketplaceListing, useMarketplaces, type MarketplaceListingView } from "../api/skills";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { formatLocale } from "../i18n/i18n";
import InstallDialog from "./InstallDialog";

const day = () => new Intl.DateTimeFormat(formatLocale(), { day: "numeric", month: "short", year: "numeric" });

/**
 * Her marketplaces (skills design §3.9): GitHub repositories added as owner/repo, browsed on demand and their skills
 * installed after a look at what they bring. The tab exists only where the admin has marketplaces on. The list is the
 * shared one (UX package spec §11.11); what the one browsed offers follows it.
 */
export default function Marketplaces() {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const marketplaces = useMarketplaces();
  const [repo, setRepo] = useState("");
  const [browsing, setBrowsing] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["skills", "marketplaces"] });
  const add = useMutation({
    mutationFn: () => addMarketplace(repo.trim()),
    onSuccess: async () => {
      setRepo("");
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: removeMarketplace,
    onSuccess: async (_, removed) => {
      if (browsing === removed) setBrowsing(null);
      await refresh();
    },
  });

  if (marketplaces.isPending) return <p className="text-text-body">{t("common.loading")}</p>;
  if (marketplaces.isError) return <FormError>{errorText(marketplaces.error)}</FormError>;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (repo.trim()) add.mutate();
  };
  return (
    <>
      <p className="text-text-body">{t("skills.marketplaces.lead")}</p>
      <form onSubmit={submit} className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-repo`} className={labelClass}>
          {t("skills.source.repository")}
        </label>
        {/* The field its own row, Add below at its own width: beside it, the button's w-full took the row from the
            field's flex-1 (found in 0.9.0-pre.1). */}
        <input
          id={`${id}-repo`}
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
          placeholder="owner/repo" // i18n-ignore: GitHub's own notation
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={inputClass}
        />
        <div className="pt-1.5">
          <button type="submit" disabled={add.isPending || !repo.trim()} className={primaryButtonClass.replace("w-full ", "")}>
            {t("common.add")}
          </button>
        </div>
      </form>
      {add.isError && <FormError>{errorText(add.error)}</FormError>}
      {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
      <ListView
        title={t("skills.marketplaces.title")}
        things={t("skills.marketplaces.things")}
        items={marketplaces.data.marketplaces.map(
          (m): DataItem => ({
            id: m.repo,
            title: m.repo,
            mono: true,
            meta: t("skills.marketplaces.added", { when: day().format(new Date(m.addedAt)) }),
            primaryAction: { label: browsing === m.repo ? t("common.close") : t("skills.marketplaces.browse"), onSelect: () => setBrowsing(browsing === m.repo ? null : m.repo) },
            removal: { label: t("skills.marketplaces.remove", { repo: m.repo }), consequence: t("skills.marketplaces.removeConsequence"), run: () => remove.mutate(m.repo) },
          }),
        )}
        empty={t("skills.marketplaces.empty")}
      />
      {browsing && (
        <section aria-labelledby={`${id}-browsing`} className="flex min-w-0 flex-col gap-2">
          <h2 id={`${id}-browsing`} className="font-mono text-[0.9375rem] break-all text-text">
            {browsing}
          </h2>
          <Listing repo={browsing} />
        </section>
      )}
    </>
  );
}

function Listing({ repo }: { repo: string }) {
  const { t } = useTranslation();
  const listing = useMarketplaceListing(repo);
  if (listing.isPending) return <p className="text-text-body">{t("common.loading")}</p>;
  if (listing.isError) return <FormError>{errorText(listing.error)}</FormError>;
  return <Offer data={listing.data} />;
}

function Offer({ data }: { data: MarketplaceListingView }) {
  const { t } = useTranslation();
  const [installing, setInstalling] = useState<{ path: string; name: string } | null>(null);
  const [installed, setInstalled] = useState<string | null>(null);
  const empty = data.skills.length === 0 && data.plugins.length === 0;
  return (
    <div className="flex flex-col gap-2">
      {data.note && <p className="text-text-body">{data.note}</p>}
      {empty && <p className="text-text-body">{t("skills.marketplaces.noSkills")}</p>}
      {installed && (
        <p role="status" className="text-text">
          {t("skills.marketplaces.installedTo", { path: installed })}
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {data.skills.map((s) => (
          <li key={s.path} className="flex min-w-0 flex-col gap-1 border-t border-line pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-mono text-sm font-bold break-words text-text">{s.name}</h4>
              {s.installable && (
                <button type="button" onClick={() => setInstalling({ path: s.path, name: s.name })} className={secondaryButtonClass}>
                  {t("skills.marketplaces.install")}
                </button>
              )}
            </div>
            {s.description && <p className="text-text-body">{s.description}</p>}
            {s.plugin && <p className="text-sm text-muted">{t("skills.marketplaces.plugin", { name: s.plugin })}</p>}
            {!s.installable && <p className="text-text-body">{s.reason ? t("skills.marketplaces.notInstallableBecause", { reason: s.reason }) : t("skills.marketplaces.notInstallable")}</p>}
            {s.warnings.map((w) => (
              <p key={w} className="text-sm text-muted">
                {w}
              </p>
            ))}
          </li>
        ))}
        {data.plugins.map((p) => (
          <li key={`plugin:${p.name}`} className="flex min-w-0 flex-col gap-1 border-t border-line pt-2">
            <h4 className="font-mono text-sm font-bold break-words text-text">{p.name}</h4>
            <p className="text-text-body">{p.source ? t("skills.marketplaces.elsewhereAt", { source: p.source }) : t("skills.marketplaces.elsewhere")}</p>
          </li>
        ))}
      </ul>
      {installing && (
        <InstallDialog
          repo={data.repo}
          commit={data.commit}
          path={installing.path}
          name={installing.name}
          onClose={() => setInstalling(null)}
          onInstalled={(path) => {
            setInstalling(null);
            setInstalled(path);
          }}
        />
      )}
    </div>
  );
}
