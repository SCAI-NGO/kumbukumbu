// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { Ban, Plug } from "lucide-react";
import { useState } from "react";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useVaults, type VaultView } from "../api/notes";
import type { components } from "../api/schema";
import type { MenuItem } from "../components/Menu";
import { FormError } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { AccessToolbar, inUsageOrder, type UsageOrder } from "./accessList";
import DavConnect from "./DavConnect";
import { endText, isOver, usedText } from "./dates";
import NewShareDialog from "./NewShareDialog";
import RevokeDialog from "./RevokeDialog";
import { vaultSummary } from "./rights";
import { useReveal } from "./useReveal";

type DavShare = components["schemas"]["DavShareView"];

/**
 * The user's WebDAV shares (WebDAV design §3.2, §3.13): made here, the password shown once on the connect page,
 * revoked here. Listed and made while the server has WebDAV switched off too; they work once it is on.
 */
export default function DavShares({ onRevealChange }: { onRevealChange?(revealing: boolean): void }) {
  const shares = useQuery({ queryKey: ["dav-shares"], queryFn: () => call(api.GET("/api/dav-shares")) });
  const [creating, setCreating] = useState(false);
  // The new password lives here, in component state only, until the connect page is done.
  const [created, reveal] = useReveal<{ share: DavShare; password: string }>(onRevealChange);
  // A share's connect page from its row: no password, which the app doesn't have any more.
  const [connecting, setConnecting] = useState<DavShare | null>(null);
  const [revoking, setRevoking] = useState<DavShare | null>(null);
  const [order, setOrder] = useState<UsageOrder>("newest");
  const vaults = useVaults();

  if (created) return <DavConnect share={created.share} password={created.password} onDone={() => reveal(null)} />;
  if (connecting) return <DavConnect share={connecting} onDone={() => setConnecting(null)} />;

  const list = shares.data?.shares;
  const toolbar = (
    <AccessToolbar
      hint="For file managers and sync tools: Dolphin, Finder, rclone."
      things="WebDAV shares"
      order={order}
      onOrder={setOrder}
      sortable={(list?.length ?? 0) > 1}
      create={{ label: "New share", onClick: () => setCreating(true) }}
    />
  );
  // A revoked or expired share mounts nothing: neither the steps nor revoking would help.
  const actionsOf = (share: DavShare): MenuItem[] | undefined =>
    isOver(share)
      ? undefined
      : [
          { label: "How to connect", icon: Plug, group: "open", onSelect: () => setConnecting(share) },
          { label: "Revoke…", icon: Ban, group: "danger", danger: true, onSelect: () => setRevoking(share) },
        ];

  return (
    <>
      {shares.data?.enabled === false && (
        <p role="note" className="text-warning">
          WebDAV is switched off on this server; shares work once it is on.
        </p>
      )}
      {shares.isError && <FormError>{errorText(shares.error)}</FormError>}
      {/* Always there, so the toolbar stays put as the list comes. */}
      <ListView
        title="WebDAV"
        things="WebDAV shares"
        items={inUsageOrder(list ?? [], order).map((share) => itemOf(share, vaults.data, actionsOf(share)))}
        toolbar={toolbar}
        empty={list ? "The WebDAV shares you make appear here." : ""}
        history={(over) => `${over.length} revoked or expired`}
      />


      {creating && (
        <NewShareDialog
          onClose={() => setCreating(false)}
          onCreated={({ password, share }) => {
            setCreating(false);
            reveal({ share, password });
          }}
        />
      )}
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
    badge: <span className="flex-none break-all font-mono text-[13px] text-muted">{share.username}</span>,
    detail: (
      <>
        <p>{summary}</p>
        {/* The server names lost vaults by id only: the share no longer opens them, so their names aren't hers to read. */}
        {!over && lost > 0 && (
          <p role="note" className="text-warning">
            This share lost {lost === 1 ? "a vault" : `${lost} vaults`} when {lost === 1 ? "it was" : "they were"} re-encrypted; make a new share for{" "}
            {lost === 1 ? "it" : "them"}.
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
