// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { Ban, Plug } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useVaults, type VaultView } from "../api/notes";
import type { components } from "../api/schema";
import type { MenuItem } from "../components/Menu";
import { FormError } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { formatLocale, i18n } from "../i18n/i18n";
import { AccessToolbar, inUsageOrder, type UsageOrder } from "./accessList";
import DavConnect from "./DavConnect";
import { endText, isOver, usedText } from "./dates";
import RevokeDialog from "./RevokeDialog";
import { vaultSummary } from "./rights";

type DavShare = components["schemas"]["DavShareView"];

/**
 * The user's WebDAV shares (WebDAV design §3.2, §3.13): made here, the password shown once on the connect page,
 * revoked here. Listed and made while the server has WebDAV switched off too; they work once it is on.
 */
export default function DavShares({ onNew }: { onNew(): void }) {
  const { t } = useTranslation();
  const shares = useQuery({ queryKey: ["dav-shares"], queryFn: () => call(api.GET("/api/dav-shares")) });
  // A share's connect page from its row: no password, which the app doesn't have any more.
  const [connecting, setConnecting] = useState<DavShare | null>(null);
  const [revoking, setRevoking] = useState<DavShare | null>(null);
  const [order, setOrder] = useState<UsageOrder>("newest");
  const vaults = useVaults();

  if (connecting) return <DavConnect share={connecting} onDone={() => setConnecting(null)} />;

  const list = shares.data?.shares;
  const toolbar = (
    <AccessToolbar
      hint={t("routes.davShares.hint")}
      things={t("routes.davShares.things")}
      order={order}
      onOrder={setOrder}
      sortable={(list?.length ?? 0) > 1}
      create={{ label: t("routes.davShares.new"), onClick: onNew }}
    />
  );
  // A revoked or expired share mounts nothing: neither the steps nor revoking would help.
  const actionsOf = (share: DavShare): MenuItem[] | undefined =>
    isOver(share)
      ? undefined
      : [
          { label: t("routes.davShares.howToConnect"), icon: Plug, group: "open", onSelect: () => setConnecting(share) },
          { label: t("routes.keys.revoke"), icon: Ban, group: "danger", danger: true, onSelect: () => setRevoking(share) },
        ];

  return (
    <>
      {shares.data?.enabled === false && (
        <p role="note" className="text-warning">
          {t("routes.davShares.off")}
        </p>
      )}
      {shares.isError && <FormError>{errorText(shares.error)}</FormError>}
      {/* Always there, so the toolbar stays put as the list comes. */}
      <ListView
        title={t("routes.davShares.title")}
        things={t("routes.davShares.things")}
        items={inUsageOrder(list ?? [], order).map((share) => itemOf(share, vaults.data, actionsOf(share)))}
        toolbar={toolbar}
        empty={list ? t("routes.davShares.empty") : ""}
        history={(over) => t("routes.keys.history", { count: over.length, n: over.length.toLocaleString(formatLocale()) })}
      />

      {revoking && <RevokeDialog share={revoking} onClose={() => setRevoking(null)} />}
    </>
  );
}

function itemOf(share: DavShare, vaults: VaultView[] | undefined, actions: MenuItem[] | undefined): DataItem {
  const over = isOver(share);
  const lost = share.lostVaults.length;
  const summary = vaultSummary(share.vaults, [], vaults);
  return {
    id: share.id,
    title: share.label,
    badge: <span className="flex-none break-all font-mono text-[0.8125rem] text-muted">{share.username}</span>,
    detail: (
      <>
        <p>{summary}</p>
        {/* The server names lost vaults by id only: the share no longer opens them, so their names aren't hers to read. */}
        {!over && lost > 0 && (
          <p role="note" className="text-warning">
            {i18n.t("routes.davShares.lost", { count: lost, n: lost.toLocaleString(formatLocale()) })}
          </p>
        )}
      </>
    ),
    meta: `${usedText(share)} · ${endText(share)}`,
    searchText: `${summary} ${share.username}`,
    archived: over,
    actions,
  };
}
