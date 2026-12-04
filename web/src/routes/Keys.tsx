// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { Ban } from "lucide-react";
import { useState } from "react";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useVaults, type VaultView } from "../api/notes";
import type { components } from "../api/schema";
import type { MenuItem } from "../components/Menu";
import { FormError } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { endText, isOver, usedText } from "./dates";
import { useInstructionsMode } from "./InstructionsMode";
import KeyReveal from "./KeyReveal";
import { useCurlEnabled, useLinkedRow, useMayFetch } from "./MayFetch";
import NewKeyDialog from "./NewKeyDialog";
import RevokeDialog from "./RevokeDialog";
import { AccessToolbar, inUsageOrder, kindBadgeClass, VaultDetail, type UsageOrder } from "./accessList";
import { mixedVault, vaultSummary } from "./rights";
import { useReveal } from "./useReveal";

type ApiKey = components["schemas"]["ApiKeyView"];

/** The user's API keys for agents: made here, shown once, revoked here. */
export default function Keys({ onRevealChange }: { onRevealChange?(revealing: boolean): void }) {
  const keys = useQuery({ queryKey: ["keys"], queryFn: () => call(api.GET("/api/keys")) });
  const [creating, setCreating] = useState(false);
  // The new key lives here, in component state only, until the reveal is done.
  const [created, reveal] = useReveal<{ name: string; key: string }>(onRevealChange);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [order, setOrder] = useState<UsageOrder>("newest");
  const vaults = useVaults();
  const curl = useCurlEnabled();
  const instructions = useInstructionsMode("keys");
  const fetching = useMayFetch("keys");
  useLinkedRow(keys.data !== undefined && !created);

  if (created) return <KeyReveal name={created.name} value={created.key} onDone={() => reveal(null)} />;

  const toolbar = (
    <AccessToolbar
      hint="For agents that run on a machine: Claude Code, scripts."
      things="API keys"
      order={order}
      onOrder={setOrder}
      sortable={(keys.data?.length ?? 0) > 1}
      create={{ label: "New key", onClick: () => setCreating(true) }}
    />
  );
  const actionsOf = (key: ApiKey): MenuItem[] | undefined => {
    // An expired key opens nothing already; revoking it would change nothing.
    if (isOver(key)) return undefined;
    // A device has no instructions and never fetches.
    const agent = key.kind !== "device";
    return [
      ...(agent ? [instructions.item(key.id, key.instructions)] : []),
      ...(agent && curl ? [fetching.item(key.id, key.mayFetch)] : []),
      { label: "Revoke…", icon: Ban, group: "danger", danger: true, onSelect: () => setRevoking(key) },
    ];
  };
  const error = keys.error ?? instructions.error ?? fetching.error;

  return (
    <>
      {error && <FormError>{errorText(error)}</FormError>}
      {/* Always there, so the toolbar stays put as the list comes. */}
      <ListView
        title="API keys"
        things="API keys"
        items={inUsageOrder(keys.data ?? [], order).map((key) => itemOf(key, vaults.data, actionsOf(key)))}
        toolbar={toolbar}
        empty={keys.data ? "The API keys you make appear here." : ""}
        history={(over) => `${over.length} revoked or expired`}
      />


      {creating && (
        <NewKeyDialog
          onClose={() => setCreating(false)}
          onCreated={({ key, apiKey }) => {
            setCreating(false);
            reveal({ name: apiKey.name, key });
          }}
        />
      )}
      {revoking && <RevokeDialog apiKey={revoking} onClose={() => setRevoking(null)} />}
    </>
  );
}

function itemOf(key: ApiKey, vaults: VaultView[] | undefined, actions: MenuItem[] | undefined): DataItem {
  const over = isOver(key);
  const summary = vaultSummary(key.vaults, key.publish, vaults);
  return {
    id: key.id,
    // Where a refusal's link lands ("This app may not fetch from the web. Allow it: …#key-<id>").
    anchor: `key-${key.id}`,
    title: key.name,
    badge: (
      <>
        {key.kind === "device" && <span className={kindBadgeClass}>Obsidian device</span>}
        <span className="flex-none font-mono text-[13px] text-muted">{key.prefix}…</span>
      </>
    ),
    detail: <VaultDetail summary={summary} mixed={over ? null : mixedVault(vaults, Object.keys(key.vaults))} />,
    meta: `${usedText(key)} · ${endText(key)}`,
    searchText: summary,
    archived: over,
    actions,
  };
}
