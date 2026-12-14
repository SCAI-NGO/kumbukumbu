// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Copy, ShieldCheck } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useVaults, type VaultView } from "../api/notes";
import type { components } from "../api/schema";
import type { MenuItem } from "../components/Menu";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { useDialog } from "../hooks/useDialog";
import { formatLocale, i18n } from "../i18n/i18n";
import { AccessToolbar, inUsageOrder, kindBadgeClass, VaultDetail, type UsageOrder } from "./accessList";
import { date, endText, usedText } from "./dates";
import { useInstructionsMode } from "./InstructionsMode";
import { useCurlEnabled, useLinkedRow, useMayFetch } from "./MayFetch";
import { grant, publishing, VaultMatrix, type Right } from "./accessForm";
import { mixedVault, notForAiVaults, vaultSummary } from "./rights";

type Connection = components["schemas"]["ConnectionView"];

/** Why the server ended or interrupted a connection, in the words the user would use. */
const reasons = ["revoked", "vault_deleted", "sharing_ended", "password_changed", "recovery", "deactivated", "refresh_reused", "code_reused", "client_revoked", "rights_changed", "rekeyed", "private_strip"] as const;
const isReason = (reason: string): reason is (typeof reasons)[number] => (reasons as readonly string[]).includes(reason);

/** A live connection's state where it says something (spec §0.13): connected goes without saying. */
function statusOf(c: Connection): DataItem["status"] {
  switch (c.state) {
    case "connected":
      return undefined;
    case "waiting":
      return { label: i18n.t("routes.connections.waiting"), tone: "neutral" };
    case "needs_reconnect":
      // Something to do: the row comes first.
      return { label: i18n.t("routes.connections.needsReconnect"), tone: "warn" };
    default:
      return { label: c.state, tone: "neutral" };
  }
}

/** The meta line: why it needs a reconnect first, then made, used, and how it ends or ended, with why. */
function metaOf(c: Connection) {
  // A reason this app does not know yet is left out rather than shown raw.
  const reason = c.reason && isReason(c.reason) ? i18n.t(`routes.connections.reasons.${c.reason}`) : undefined;
  const why =
    c.state === "needs_reconnect"
      ? [reason ? i18n.t("routes.connections.reconnectBecause", { reason: `${reason[0].toUpperCase()}${reason.slice(1)}` }) : i18n.t("routes.connections.reconnect")]
      : [];
  const revoked = { date: c.revokedAt ? date(c.revokedAt) : "", reason: reason ?? "" };
  const end =
    c.state === "revoked"
      ? i18n.t(`routes.connections.revoked${c.revokedAt ? "On" : ""}${reason ? "Because" : ""}`, revoked)
      : c.state === "expired" && !c.expiresAt
        ? i18n.t("routes.connections.expired")
        : endText({ revokedAt: null, expiresAt: c.expiresAt });
  return [...why, usedText(c), end].join(" · ");
}

export const isOver = (c: Connection) => c.state === "revoked" || c.state === "expired";

/** The user's connections for apps that sign in with OAuth: made here, their address copied, changed and revoked here. */
export default function Connections({ onNew }: { onNew(): void }) {
  const { t } = useTranslation();
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => call(api.GET("/api/connections")) });
  const [changing, setChanging] = useState<Connection | null>(null);
  const [revoking, setRevoking] = useState<Connection | null>(null);
  const [order, setOrder] = useState<UsageOrder>("newest");
  const [copyFailed, setCopyFailed] = useState(false);
  const vaults = useVaults();
  const curl = useCurlEnabled();
  const instructions = useInstructionsMode("connections");
  const fetching = useMayFetch("connections");
  useLinkedRow(connections.data !== undefined);

  const toolbar = (
    <AccessToolbar
      hint={t("routes.connections.hint")}
      things={t("routes.connections.things")}
      order={order}
      onOrder={setOrder}
      sortable={(connections.data?.length ?? 0) > 1}
      create={{ label: t("routes.connections.new"), onClick: onNew }}
    />
  );
  const actionsOf = (c: Connection): MenuItem[] | undefined =>
    isOver(c)
      ? undefined
      : [
          {
            label: t("routes.connections.copy"),
            icon: Copy,
            group: "copy",
            onSelect: () =>
              navigator.clipboard.writeText(c.url).then(
                () => setCopyFailed(false),
                () => setCopyFailed(true),
              ),
          },
          { label: t("routes.connections.changeRights"), icon: ShieldCheck, group: "organise", onSelect: () => setChanging(c) },
          instructions.item(c.id, c.instructions),
          ...(curl ? [fetching.item(c.id, c.mayFetch)] : []),
          { label: t("routes.keys.revoke"), icon: Ban, group: "danger", danger: true, onSelect: () => setRevoking(c) },
        ];
  const error = connections.error ?? instructions.error ?? fetching.error;

  return (
    <>
      {error && <FormError>{errorText(error)}</FormError>}
      {copyFailed && <FormError>{t("routes.connections.copyFailed")}</FormError>}
      {/* Always there, so the toolbar stays put as the list comes. */}
      <ListView
        title={t("routes.connections.title")}
        things={t("routes.connections.things")}
        items={inUsageOrder(connections.data ?? [], order).map((c) => itemOf(c, vaults.data, actionsOf(c)))}
        toolbar={toolbar}
        empty={connections.data ? t("routes.connections.empty") : ""}
        history={(over) => t("routes.keys.history", { count: over.length, n: over.length.toLocaleString(formatLocale()) })}
      />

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
        {!c.client.verified && ` · ${i18n.t("routes.connections.selfRegistered")}`}
      </span>
    ),
    detail: <VaultDetail summary={summary} mixed={over ? null : mixedVault(vaults, Object.keys(c.vaults))} notForAi={!over ? notForAiVaults(vaults, Object.keys(c.vaults)) : []} />,
    status: over ? undefined : statusOf(c),
    meta: metaOf(c),
    searchText: [summary, c.client?.name, c.client?.host].filter(Boolean).join(" "),
    archived: over,
    actions,
  };
}

/**
 * New rights per vault, starting from `proposed` where given (Skills' "Give it read access…"), else from the rights it
 * has. The server ends the app's sign-in, so it has to reconnect.
 */
export function RightsDialog({ connection, proposed, onClose }: { connection: Connection; proposed?: Record<string, Right>; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const vaults = useVaults();
  const [chosen, setChosen] = useState<Record<string, Right>>(proposed ?? (connection.vaults as Record<string, Right>));
  // Sent back as it is unless changed: a change of rights without it takes May publish away. Kept on purpose also
  // while its box is hidden (publishing switched off, or the session not loaded yet).
  const [publish, setPublish] = useState<string[]>(connection.publish);
  const granted = grant(chosen);

  const save = useMutation({
    mutationFn: () => call(api.PUT("/api/connections/{id}/vaults", { params: { path: { id: connection.id } }, body: { vaults: granted, ...publishing(publish) } })),
    onSuccess: async () => {
      // The skills list names the connections without the vault Skills.
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["connections"] }), queryClient.invalidateQueries({ queryKey: ["skills"], exact: true })]);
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
        <h2 id={`${id}-title`} className="text-[1.375rem] font-bold text-text">
          {t("routes.connections.rightsTitle")}
        </h2>
        <p className="break-words text-text-body">{connection.name}</p>
        <VaultMatrix vaults={vaults} chosen={chosen} onChange={setChosen} publish={publish} onPublishChange={setPublish}>
          {t("routes.connections.rightsHint")}
        </VaultMatrix>
        {save.isError && <FormError>{errorText(save.error)}</FormError>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={save.isPending || Object.keys(granted).length === 0} className={primaryButtonClass}>
            {t("common.save")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** "Revoke this connection?": Escape cancels. The app loses access at once and the address is spent. */
function RevokeDialog({ connection, onClose }: { connection: Connection; onClose(): void }) {
  const { t } = useTranslation();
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
          {t("routes.revoke.title", { name: connection.name })}
        </h2>
        <p className="text-text-body">{t("routes.connections.revokeText")}</p>
        {revoke.isError && <FormError>{errorText(revoke.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="button" disabled={revoke.isPending} onClick={() => revoke.mutate()} className={`${primaryButtonClass} flex-1`}>
            {t("routes.revoke.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
