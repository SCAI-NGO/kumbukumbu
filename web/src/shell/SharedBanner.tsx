// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { ownerAtStart, useEmbeddingProviders, useVaults, type VaultView } from "../api/notes";
import { useDismissNotice, useMemberNotices, useProviderSeen } from "../api/sharing";
import { FormError, secondaryButtonClass } from "../components/form";
import { formatLocale } from "../i18n/i18n";
import { VaultOffer } from "../outside/VaultOffer";
import { LeaveVaultDialog } from "./MemberPanel";

const bannerClass = "mx-3 mb-2 flex flex-col gap-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text";

const day = (at: string) => new Intl.DateTimeFormat(formatLocale(), { day: "numeric", month: "long", year: "numeric" }).format(new Date(at));

/**
 * The owner chose another embedding provider (collab design §8.5): the member's searches leave the vault out until she
 * OKs it, and she may leave instead. It stays until one of the two.
 */
function ProviderBanner({ vault }: { vault: VaultView }) {
  const { t } = useTranslation();
  const providers = useEmbeddingProviders();
  const seen = useProviderSeen();
  const [leaving, setLeaving] = useState(false);
  const provider = providers.data?.find((p) => p.name === vault.embeddings);
  return (
    <section aria-label={t("shell.sharedBanner.providerChanged")} className={bannerClass}>
      <p>
        <Trans i18nKey="shell.sharedBanner.changed" values={{ owner: ownerAtStart(vault), vault: vault.name, provider: provider?.label ?? vault.embeddings }} components={{ em: <em /> }} />{" "}
        {provider?.encrypted === false && `${t("shell.sharedBanner.unencrypted", { provider: provider.label })} `}
        <Trans i18nKey="shell.sharedBanner.untilOk" values={{ vault: vault.name }} components={{ em: <em /> }} />
      </p>
      {seen.isError && <FormError>{errorText(seen.error)}</FormError>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={seen.isPending}
          onClick={() => seen.mutate({ membership: vault.membership!, provider: vault.embeddings })}
          className={secondaryButtonClass}
        >
          {t("shell.sharedBanner.ok")}
        </button>
        <button type="button" onClick={() => setLeaving(true)} className={secondaryButtonClass}>
          {t("shell.sharedBanner.leave")}
        </button>
      </div>
      {leaving && <LeaveVaultDialog vault={vault.name} membership={vault.membership!} onClose={() => setLeaving(false)} />}
    </section>
  );
}

/**
 * What is said of a vault above its notes. To its owner: search by meaning would run at an outside provider (ADR 0228).
 * To a member of one shared with her: a changed embedding provider, the closing period
 * after the owner's deletion (§7.3), the owner deactivated (§7.4). With `refusal`, the open note can't be changed, and
 * this says why where no banner does.
 */
export default function SharedBanner({ vault: name, refusal }: { vault: string | null; refusal?: string | null }) {
  const { t } = useTranslation();
  const vaults = useVaults();
  const vault = name ? vaults.data?.find((v) => v.name === name) : undefined;
  if (!vault) return null;
  if (vault.closingAt) {
    return (
      <p role="status" className={bannerClass}>
        {t("shell.sharedBanner.closing", { vault: vault.name, day: day(vault.closingAt) })}
      </p>
    );
  }
  if (vault.ownerInactive) {
    return (
      <p role="status" className={bannerClass}>
        {t("shell.sharedBanner.inactive", { owner: ownerAtStart(vault) })}
      </p>
    );
  }
  return (
    <>
      {vault.providerChanged && vault.membership && <ProviderBanner vault={vault} />}
      {vault.embeddingsOffer && <VaultOffer vault={vault} className={bannerClass} />}
      {refusal && <p className="mx-3 mb-2 text-sm text-muted">{refusal}</p>}
    </>
  );
}

/** Notices of shared vaults, by the member's own name for them; each until dismissed. */
export function MemberNotices() {
  const { t } = useTranslation();
  const notices = useMemberNotices();
  const dismiss = useDismissNotice();
  if (!notices.data?.length) return null;
  return (
    <ul aria-label={t("shell.sharedBanner.notices")} className="flex flex-col">
      {notices.data.map((n) => (
        <li key={n.id} className={`${bannerClass} flex-row items-center justify-between`}>
          <span className="min-w-0 break-words">{n.text}</span>
          <button type="button" disabled={dismiss.isPending} onClick={() => dismiss.mutate(n.id)} aria-label={t("shell.sharedBanner.dismissThis", { text: n.text })} className={secondaryButtonClass}>
            {t("shell.skillsNotice.dismiss")}
          </button>
        </li>
      ))}
    </ul>
  );
}
