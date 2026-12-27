// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trans, useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { isNotForAi, useEmbeddingProviders, type VaultView } from "../api/notes";
import { FormError, secondaryButtonClass } from "../components/form";
import { formatLocale } from "../i18n/i18n";

/**
 * The server's default for search by meaning is an outside provider, and the vault's owner never chose (ADR 0228): asked
 * whether its text may go there, or, where it was sent there before anybody asked, told so. Either answer is stored as the
 * vault's choice, and nothing asks again.
 */
export function VaultOffer({ vault, className }: { vault: VaultView; className: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const provider = useEmbeddingProviders().data?.find((p) => p.name === vault.embeddingsOffer);
  const choose = useMutation({
    mutationFn: (chosen: string) => call(api.PUT("/api/vaults/{vault}/embeddings", { params: { path: { vault: vault.name } }, body: { provider: chosen } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["vaults"] }),
  });
  if (!provider) return null;
  const there = vault.embeddings === provider.name;
  const members = Number(vault.members ?? 0);
  return (
    <section aria-label={t("shell.embeddings.title", { vault: vault.name })} className={className}>
      <p>
        <Trans i18nKey={there ? "outside.vault.there" : "outside.vault.ready"} values={{ vault: vault.name, provider: provider.label }} components={{ em: <em /> }} />
      </p>
      {!there && members > 0 && (
        <p>
          {t("shell.embeddings.sharedWith", { vault: vault.name, count: members, n: members.toLocaleString(formatLocale()) })} {t("shell.embeddings.membersGo", { provider: provider.label })}
        </p>
      )}
      {isNotForAi(vault) && <p className="text-warning">{t("shell.embeddings.notForAi", { vault: vault.name, provider: provider.label })}</p>}
      <p className="text-muted">{t("outside.terms", { provider: provider.label })}</p>
      {choose.isError && <FormError>{errorText(choose.error)}</FormError>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={choose.isPending} onClick={() => choose.mutate(provider.name)} className={secondaryButtonClass}>
          {there ? t("outside.vault.allRight") : t("shell.embeddings.sendTo", { provider: provider.label })}
        </button>
        <button type="button" disabled={choose.isPending} onClick={() => choose.mutate("internal")} className={secondaryButtonClass}>
          {there ? t("outside.vault.back") : t("outside.vault.keep")}
        </button>
      </div>
    </section>
  );
}
