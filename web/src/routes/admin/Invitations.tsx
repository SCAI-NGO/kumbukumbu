// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/admin-client/src/routes/invitations/index.tsx)
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import type { components } from "../../api/schema";
import { Ban, Ticket } from "lucide-react";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import type { DataItem } from "../../components/list/items";
import ListView from "../../components/list/ListView";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import { date } from "../dates";
import { useIsAdmin } from "./AdminOnly";
import InvitationReveal from "./InvitationReveal";
import NewInvitationDialog from "./NewInvitationDialog";

type Invitation = components["schemas"]["AdminInvitationView"];

const DAY = 24 * 60 * 60 * 1000;

function expiresIn(iso: string, t: TFunction) {
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / DAY);
  return days <= 1 ? t("admin.invitations.withinADay") : t("admin.invitations.expiresIn", { count: days, n: days.toLocaleString(formatLocale()) });
}

/** What became of it, in one line: when it expires, or when and by whom it was used. */
function metaOf(i: Invitation, username: (id: string) => string | undefined, t: TFunction) {
  if (i.state === "open") return t("admin.invitations.open", { expires: expiresIn(i.expiresAt, t), date: date(i.createdAt) });
  if (i.state === "used") {
    const by = i.usedBy && username(i.usedBy);
    return by ? t("admin.invitations.usedBy", { date: date(i.usedAt ?? i.createdAt), by }) : t("admin.invitations.used", { date: date(i.usedAt ?? i.createdAt) });
  }
  if (i.state === "revoked") return t("admin.invitations.revoked", { date: date(i.revokedAt ?? i.createdAt) });
  return t("admin.invitations.expired", { date: date(i.expiresAt) });
}

/** "2 used · 1 expired": what the collapsed history holds. */
function historyOf(archived: DataItem[], t: TFunction) {
  const counts = new Map<string, number>();
  for (const i of archived) counts.set(i.sortKeys!.state as string, (counts.get(i.sortKeys!.state as string) ?? 0) + 1);
  return (["used", "expired", "revoked"] as const)
    .flatMap((s) => {
      const count = counts.get(s);
      return count ? [t(`admin.invitations.count.${s}`, { count, n: count.toLocaleString(formatLocale()) })] : [];
    })
    .join(" · ");
}

/**
 * The invitations made so far, and the way to make another (UX package spec §10.5): open ones first, with when they
 * expire; the used, expired and revoked ones collapsed at the end. The note is the title, the role a badge.
 */
export default function Invitations() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin() === true;
  const invitations = useQuery({ queryKey: ["admin", "invitations"], queryFn: () => call(api.GET("/api/admin/invitations")), enabled: isAdmin });
  // Who used one: the users' own list, which the Users page shares.
  const users = useQuery({ queryKey: ["admin", "users"], queryFn: () => call(api.GET("/api/admin/users")), enabled: isAdmin });
  const [creating, setCreating] = useState(false);
  // The link lives here, in component state only, until the reveal is done.
  const [link, setLink] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<Invitation | null>(null);

  if (link) {
    return <InvitationReveal link={link} onDone={() => setLink(null)} />;
  }

  const username = (id: string) => users.data?.find((u) => u.id === id)?.username;
  const items: DataItem[] = (invitations.data ?? []).map((i) => ({
    id: i.id,
    icon: Ticket,
    title: i.note || (i.role === "admin" ? t("admin.invitations.adminInvitation") : t("admin.invitations.userInvitation")),
    meta: metaOf(i, username, t),
    status: { label: i.role === "admin" ? t("admin.roles.admin") : t("admin.roles.user"), tone: "neutral" },
    archived: i.state !== "open",
    sortKeys: { state: i.state },
    actions: i.state === "open" ? [{ label: t("admin.invitations.revoke"), icon: Ban, danger: true, onSelect: () => setRevoking(i) }] : undefined,
  }));

  return (
    <>
      {invitations.isError && <FormError>{errorText(invitations.error)}</FormError>}
      {invitations.data && (
        <ListView
          title={t("admin.invitations.title")}
          things={t("admin.invitations.things")}
          items={items}
          empty={t("admin.invitations.empty")}
          history={(archived) => historyOf(archived, t)}
          action={
            <button type="button" onClick={() => setCreating(true)} className={secondaryButtonClass}>
              {t("admin.invitations.new")}
            </button>
          }
        />
      )}

      {creating && (
        <NewInvitationDialog
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            setLink(created);
          }}
        />
      )}
      {revoking && <RevokeDialog invitation={revoking} onClose={() => setRevoking(null)} />}
    </>
  );
}

/** "Revoke this invitation?": Escape cancels. The link stops working at once. */
function RevokeDialog({ invitation, onClose }: { invitation: Invitation; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const revoke = useMutation({
    mutationFn: () => call(api.DELETE("/api/admin/invitations/{id}", { params: { path: { id: invitation.id } } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "invitations"] });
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
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {t("admin.invitations.revokeTitle")}
        </h2>
        <p className="text-text-body">{t("admin.invitations.revokeText")}</p>
        {revoke.isError && <FormError>{errorText(revoke.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="button" disabled={revoke.isPending} onClick={() => revoke.mutate()} className={`${primaryButtonClass} flex-1`}>
            {t("admin.invitations.revokeConfirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
