// SPDX-License-Identifier: AGPL-3.0-or-later
import { Inbox, Server, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { VaultMark } from "../api/notes";

/**
 * A vault's kind, on the right of its name (vault kinds design, ADR 0174): shared with her an inbox in blue, a web source
 * its letter in its colour (a plain W in our own type, never Wikipedia's logo), her own vault shared with others muted
 * people, a drive the "preview" pill and a server in warm pink (WebDAV drives design §10). Hidden from screen readers: the
 * entry's description says it in words.
 */
export default function VaultKindMark({ mark, size = 16 }: { mark: VaultMark | null; size?: number }) {
  const { t } = useTranslation();
  if (mark === "drive")
    return (
      <span aria-hidden data-vault-kind={mark} className="inline-flex flex-none items-center gap-1.5 text-kind-drive">
        <span className="rounded-full border border-current px-1.5 text-[0.6875rem] leading-[1.35]">{t("drives.preview")}</span>
        <Server size={size} strokeWidth={1.8} />
      </span>
    );
  if (mark === "wikipedia")
    return (
      <span
        aria-hidden
        data-vault-kind={mark}
        style={{ width: size + 2, height: size + 2, fontSize: size * 0.7 }}
        className="inline-flex flex-none items-center justify-center rounded-[5px] border-[1.5px] border-current leading-none font-bold text-kind-source"
      >
        W
      </span>
    );
  if (mark === "sharedWithMe") return <Inbox data-vault-kind={mark} size={size} strokeWidth={1.8} aria-hidden className="flex-none text-kind-shared" />;
  if (mark === "sharedByMe") return <Users data-vault-kind={mark} size={size} strokeWidth={1.8} aria-hidden className="flex-none text-muted" />;
  return null;
}

/** The colour of a kind's line below the switcher's title; her own vaults, shared or not, have none. */
export const kindLine = (mark: VaultMark | null) =>
  mark === "wikipedia" ? "bg-kind-source" : mark === "sharedWithMe" ? "bg-kind-shared" : mark === "drive" ? "bg-kind-drive" : null;
