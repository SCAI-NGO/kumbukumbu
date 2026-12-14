// SPDX-License-Identifier: AGPL-3.0-or-later
import { Inbox, Server, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { VaultMark } from "../api/notes";

/**
 * A vault's kind, on the right of its name (vault kinds design, ADR 0174): shared with her an inbox in blue, her own vault
 * shared with others muted people, a drive the "preview" pill and a server in warm pink (WebDAV drives design §10).
 * Hidden from screen readers: the entry's description says it in words. An adult vault (ADR 0186) adds a muted "18+",
 * which does speak: it is not a kind, and the owner's mark holds for everyone who reaches the vault.
 */
export default function VaultKindMark({ mark, adult = false, size = 16 }: { mark: VaultMark | null; adult?: boolean; size?: number }) {
  const { t } = useTranslation();
  return (
    <>
      {mark === "drive" && (
        <span aria-hidden data-vault-kind={mark} className="inline-flex flex-none items-center gap-1.5 text-kind-drive">
          <span className="rounded-full border border-current px-1.5 text-[0.6875rem] leading-[1.35]">{t("drives.preview")}</span>
          <Server size={size} strokeWidth={1.8} />
        </span>
      )}
      {mark === "sharedWithMe" && <Inbox data-vault-kind={mark} size={size} strokeWidth={1.8} aria-hidden className="flex-none text-kind-shared" />}
      {mark === "sharedByMe" && <Users data-vault-kind={mark} size={size} strokeWidth={1.8} aria-hidden className="flex-none text-muted" />}
      {adult && (
        <span title={t("ai.vault.adult")} className="flex-none font-mono text-[0.6875rem] leading-none text-muted">
          <span aria-hidden>18+</span>
          <span className="sr-only">{t("ai.vault.adult")}</span>
        </span>
      )}
    </>
  );
}

/** The colour of a kind's line below the switcher's title; her own vaults, shared or not, have none. */
export const kindLine = (mark: VaultMark | null) => (mark === "sharedWithMe" ? "bg-kind-shared" : mark === "drive" ? "bg-kind-drive" : null);
