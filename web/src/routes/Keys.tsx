// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { useVaults, type VaultView } from "../api/notes";
import { useState } from "react";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import type { components } from "../api/schema";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { timeText } from "../components/Sheet";
import { date, expiryText, isExpired } from "./dates";
import InstructionsMode from "./InstructionsMode";
import KeyReveal from "./KeyReveal";
import MayFetch, { useCurlEnabled, useLinkedRow } from "./MayFetch";
import NewKeyDialog from "./NewKeyDialog";
import RevokeDialog from "./RevokeDialog";
import { CappedRight, MixedWarning, mixedVault } from "./rights";
import { inUsageOrder, UsageOrderSwitch, type UsageOrder } from "./usageOrder";
import { useReveal } from "./useReveal";

type ApiKey = components["schemas"]["ApiKeyView"];


/** The user's API keys for agents: made here, shown once, revoked here. */
export default function Keys({ onRevealChange }: { onRevealChange?(revealing: boolean): void }) {
  const keys = useQuery({ queryKey: ["keys"], queryFn: () => call(api.GET("/api/keys")) });
  const [creating, setCreating] = useState(false);
  // The new key lives here, in component state only, until the reveal is done.
  const [created, reveal] = useReveal<{ name: string; key: string }>(onRevealChange);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [order, setOrder] = useState<UsageOrder>("created");
  const vaults = useVaults();
  const curl = useCurlEnabled();
  useLinkedRow(keys.data !== undefined && !created);

  if (created) return <KeyReveal name={created.name} value={created.key} onDone={() => reveal(null)} />;

  return (
    <>
      <section aria-labelledby="keys-title" className="flex min-w-0 flex-col gap-6">
        <h2 id="keys-title" className="text-[22px] font-bold text-text">
          API keys
        </h2>
        <p className="text-text-body">An API key lets an agent such as Claude Code read or write the vaults you give it, through MCP.</p>
        <button type="button" onClick={() => setCreating(true)} className={primaryButtonClass}>
          New key
        </button>

        {keys.isError && <FormError>{errorText(keys.error)}</FormError>}
        {keys.data?.length === 0 && <p className="text-muted">You have no API keys yet.</p>}
        {keys.data && keys.data.length > 1 && <UsageOrderSwitch label="Sort API keys" order={order} onOrder={setOrder} />}
        {keys.data && keys.data.length > 0 && (
          <ul className="flex flex-col gap-3">
            {inUsageOrder(keys.data, order).map((key) => (
              <KeyItem key={key.id} apiKey={key} vaults={vaults.data} curl={curl} onRevoke={() => setRevoking(key)} />
            ))}
          </ul>
        )}
      </section>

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

function KeyItem({ apiKey, vaults, curl, onRevoke }: { apiKey: ApiKey; vaults: VaultView[] | undefined; curl: boolean; onRevoke(): void }) {
  const revoked = apiKey.revokedAt !== null;
  const expired = isExpired(apiKey);
  const mixed = !revoked && !expired ? mixedVault(vaults, Object.keys(apiKey.vaults)) : null;
  return (
    // Its id is where a refusal's link lands ("This app may not fetch from the web. Allow it: …#key-<id>").
    <li
      id={`key-${apiKey.id}`}
      tabIndex={-1}
      className={`flex flex-col gap-2 rounded-[12px] border border-line bg-surface p-4 focus:outline-2 focus:outline-accent${revoked || expired ? " opacity-75" : ""}`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="min-w-0 font-medium break-words text-text">
          {apiKey.name}
          {apiKey.kind === "device" && <span className="ml-2 rounded-full border border-line px-2 py-0.5 text-[12px] font-normal text-muted">Obsidian device</span>}
        </h2>
        <span className="font-mono text-sm text-muted">{apiKey.prefix}…</span>
      </div>
      <ul className="flex flex-col text-sm text-text-body">
        {Object.entries(apiKey.vaults).map(([vault, right]) => (
          <li key={vault}>
            {vault}: <CappedRight right={right} vault={vaults?.find((v) => v.name === vault)} />
            {apiKey.publish.includes(vault) && ", may publish"}
          </li>
        ))}
      </ul>
      {mixed && <MixedWarning vault={mixed} />}
      <p className="text-sm text-muted">
        Created {date(apiKey.createdAt)} · {apiKey.lastUsedAt ? `Last used ${timeText(apiKey.lastUsedAt)}` : "Never used"}
        {revoked && ` · Revoked ${date(apiKey.revokedAt!)}`}
        {expiryText(apiKey)}
      </p>
      {apiKey.kind !== "device" && !revoked && !expired && <InstructionsMode kind="keys" id={apiKey.id} mode={apiKey.instructions} />}
      {/* A device never fetches. */}
      {curl && apiKey.kind !== "device" && !revoked && !expired && <MayFetch kind="keys" id={apiKey.id} mayFetch={apiKey.mayFetch} />}
      {/* An expired key opens nothing already; revoking it would change nothing. */}
      {!revoked && !expired && (
        <button type="button" onClick={onRevoke} aria-label={`Revoke ${apiKey.name}`} className={`${secondaryButtonClass} self-start`}>
          Revoke
        </button>
      )}
    </li>
  );
}
