// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Copy, ShieldCheck } from "lucide-react";
import { useId, useState } from "react";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useVaults, type VaultView } from "../api/notes";
import type { components } from "../api/schema";
import type { MenuItem } from "../components/Menu";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { useDialog } from "../hooks/useDialog";
import { AccessToolbar, inUsageOrder, kindBadgeClass, VaultDetail, type UsageOrder } from "./accessList";
import ConnectorReveal from "./ConnectorReveal";
import { date, endText, usedText } from "./dates";
import { useInstructionsMode } from "./InstructionsMode";
import { useCurlEnabled, useLinkedRow, useMayFetch } from "./MayFetch";
import NewConnectionDialog from "./NewConnectionDialog";
import { grant, publishing, RightsPicker, type Right } from "./NewKeyDialog";
import { mixedVault, vaultSummary } from "./rights";
import { useReveal } from "./useReveal";

type Connection = components["schemas"]["ConnectionView"];

/** Why the server ended or interrupted a connection, in the words the user would use. */
const reasons: Record<string, string> = {
  revoked: "you revoked it",
  vault_deleted: "its vaults were deleted",
  sharing_ended: "the vaults shared with you are no longer shared",
  password_changed: "your password was changed",
  recovery: "your account was recovered",
  deactivated: "your account was deactivated",
  refresh_reused: "a token was used twice, which can mean it was stolen",
  code_reused: "a sign-in code was used twice",
  client_revoked: "the app disconnected",
  rights_changed: "its rights were changed",
  rekeyed: "a vault was re-encrypted",
};

/** A live connection's state where it says something (spec §0.13): connected goes without saying. */
function statusOf(c: Connection): DataItem["status"] {
  switch (c.state) {
    case "connected":
      return undefined;
    case "waiting":
      return { label: "Waiting for the app", tone: "neutral" };
    case "needs_reconnect":
      // Something to do: the row comes first.
      return { label: "Needs reconnect", tone: "warn" };
    default:
      return { label: c.state, tone: "neutral" };
  }
}

/** The meta line: why it needs a reconnect first, then made, used, and how it ends or ended, with why. */
function metaOf(c: Connection) {
  // A reason this app does not know yet is left out rather than shown raw.
  const reason = c.reason ? reasons[c.reason] : undefined;
  const why = c.state === "needs_reconnect" ? [`${reason ? `${reason[0].toUpperCase()}${reason.slice(1)}; use` : "Use"} Reconnect in the app`] : [];
  const end =
    c.state === "revoked"
      ? `revoked${c.revokedAt ? ` ${date(c.revokedAt)}` : ""}${reason ? `: ${reason}` : ""}`
      : c.state === "expired" && !c.expiresAt
        ? "expired"
        : endText({ revokedAt: null, expiresAt: c.expiresAt });
  return [...why, usedText(c), end].join(" · ");
}

export const isOver = (c: Connection) => c.state === "revoked" || c.state === "expired";

/** The user's connections for apps that sign in with OAuth: made here, their address copied, changed and revoked here. */
export default function Connections({ onRevealChange }: { onRevealChange?(revealing: boolean): void }) {
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => call(api.GET("/api/connections")) });
  const [creating, setCreating] = useState(false);
  const [created, reveal] = useReveal<Connection>(onRevealChange);
  const [changing, setChanging] = useState<Connection | null>(null);
  const [revoking, setRevoking] = useState<Connection | null>(null);
  const [order, setOrder] = useState<UsageOrder>("newest");
  const [copyFailed, setCopyFailed] = useState(false);
  const vaults = useVaults();
  const curl = useCurlEnabled();
  const instructions = useInstructionsMode("connections");
  const fetching = useMayFetch("connections");
  useLinkedRow(connections.data !== undefined && !created);

  if (created) return <ConnectorReveal connection={created} onDone={() => reveal(null)} />;

  const toolbar = (
    <AccessToolbar
      hint="For apps that sign in through OAuth: claude.ai, ChatGPT."
      things="apps"
      order={order}
      onOrder={setOrder}
      sortable={(connections.data?.length ?? 0) > 1}
      create={{ label: "Connect an app", onClick: () => setCreating(true) }}
    />
  );
  const actionsOf = (c: Connection): MenuItem[] | undefined =>
    isOver(c)
      ? undefined
      : [
          {
            label: "Copy address",
            icon: Copy,
            group: "copy",
            onSelect: () =>
              navigator.clipboard.writeText(c.url).then(
                () => setCopyFailed(false),
                () => setCopyFailed(true),
              ),
          },
          { label: "Change rights…", icon: ShieldCheck, group: "organise", onSelect: () => setChanging(c) },
          instructions.item(c.id, c.instructions),
          ...(curl ? [fetching.item(c.id, c.mayFetch)] : []),
          { label: "Revoke…", icon: Ban, group: "danger", danger: true, onSelect: () => setRevoking(c) },
        ];
  const error = connections.error ?? instructions.error ?? fetching.error;

  return (
    <>
      {error && <FormError>{errorText(error)}</FormError>}
      {copyFailed && <FormError>The address couldn't be copied.</FormError>}
      {/* Always there, so the toolbar stays put as the list comes. */}
      <ListView
        title="Apps"
        things="apps"
        items={inUsageOrder(connections.data ?? [], order).map((c) => itemOf(c, vaults.data, actionsOf(c)))}
        toolbar={toolbar}
        empty={connections.data ? "The apps you connect appear here." : ""}
        history={(over) => `${over.length} revoked or expired`}
      />


      {creating && (
        <NewConnectionDialog
          onClose={() => setCreating(false)}
          onCreated={(view) => {
            setCreating(false);
            reveal(view);
          }}
        />
      )}
      {changing && <RightsDialog connection={changing} onClose={() => setChanging(null)} />}
      {revoking && <RevokeDialog connection={revoking} onClose={() => setRevoking(null)} />}
    </>
  );
}

function itemOf(c: Connection, vaults: VaultView[] | undefined, actions: MenuItem[] | undefined): DataItem {
  const over = isOver(c);
  const summary = vaultSummary(c.vaults, c.publish, vaults);
  return {
    id: c.id,
    // Where a refusal's link lands ("This app may not fetch from the web. Allow it: …#app-<id>").
    anchor: `app-${c.id}`,
    title: c.name,
    badge: c.client && (
      <span className={kindBadgeClass}>
        {c.client.name} · {c.client.host}
        {!c.client.verified && " · self-registered"}
      </span>
    ),
    detail: <VaultDetail summary={summary} mixed={over ? null : mixedVault(vaults, Object.keys(c.vaults))} />,
    status: over ? undefined : statusOf(c),
    meta: metaOf(c),
    searchText: [summary, c.client?.name, c.client?.host].filter(Boolean).join(" "),
    archived: over,
    actions,
  };
}

/** New rights per vault. The server ends the app's sign-in, so it has to reconnect. */
function RightsDialog({ connection, onClose }: { connection: Connection; onClose(): void }) {
  const id = useId();
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const vaults = useVaults();
  const [chosen, setChosen] = useState<Record<string, Right>>(connection.vaults as Record<string, Right>);
  // Sent back as it is unless changed: a change of rights without it takes May publish away. Kept on purpose also
  // while its box is hidden (publishing switched off, or the session not loaded yet).
  const [publish, setPublish] = useState<string[]>(connection.publish);
  const granted = grant(chosen);

  const save = useMutation({
    mutationFn: () => call(api.PUT("/api/connections/{id}/vaults", { params: { path: { id: connection.id } }, body: { vaults: granted, ...publishing(publish) } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["connections"] });
      onClose();
    },
  });

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center">
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={(e) => {
          e.preventDefault();
          if (Object.keys(granted).length > 0) save.mutate();
        }}
        className="k-sheet flex max-h-dvh w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <h2 id={`${id}-title`} className="text-[22px] font-bold text-text">
          Change rights
        </h2>
        <p className="break-words text-text-body">{connection.name}</p>
        <RightsPicker vaults={vaults} chosen={chosen} onChange={setChosen} publish={publish} onPublishChange={setPublish}>
          The app has to reconnect after this.
        </RightsPicker>
        {save.isError && <FormError>{errorText(save.error)}</FormError>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            Cancel
          </button>
          <button type="submit" disabled={save.isPending || Object.keys(granted).length === 0} className={primaryButtonClass}>
            Save
          </button>
        </div>
      </form>
    </div>
  );
}

/** "Revoke this connection?": Escape cancels. The app loses access at once and the address is spent. */
function RevokeDialog({ connection, onClose }: { connection: Connection; onClose(): void }) {
  const id = useId();
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const revoke = useMutation({
    mutationFn: () => call(api.DELETE("/api/connections/{id}", { params: { path: { id: connection.id } } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["connections"] });
      onClose();
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold break-words text-text">
          Revoke {connection.name}?
        </h2>
        <p className="text-text-body">The app loses access at once. Its address can't be used again; make a new connection instead.</p>
        {revoke.isError && <FormError>{errorText(revoke.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            Cancel
          </button>
          <button type="button" disabled={revoke.isPending} onClick={() => revoke.mutate()} className={`${primaryButtonClass} flex-1`}>
            Revoke
          </button>
        </div>
      </div>
    </div>
  );
}
