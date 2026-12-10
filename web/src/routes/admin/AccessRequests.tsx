// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { accessRequestsKey, useAccessRequests } from "../../api/accessRequests";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import type { components } from "../../api/schema";
import { dangerButtonClass, FormError, secondaryButtonClass } from "../../components/form";
import type { DataItem } from "../../components/list/items";
import ListView from "../../components/list/ListView";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import { date } from "../dates";
import { useIsAdmin } from "./AdminOnly";
import InvitationReveal from "./InvitationReveal";

type Invited = components["schemas"]["AccessRequestInvitedView"];


/**
 * Settings › Admin › Access requests (access requests design §6): who asked for an account, oldest first, each answered
 * with **Invite** (an invitation link, shown once with a ready e-mail to send it in) or declined. Either way the request
 * is deleted; the person hears only from the admin. While the list is full, a notice says how many requests were turned
 * away, with **Decline all…** (L10-05).
 */
export default function AccessRequests() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isAdmin = useIsAdmin() === true;
  const requests = useAccessRequests(isAdmin);
  // The link lives here, in component state only, until the reveal is done.
  const [invited, setInvited] = useState<Invited | null>(null);
  const [decliningAll, setDecliningAll] = useState(false);

  const done = () => {
    void queryClient.invalidateQueries({ queryKey: accessRequestsKey });
    void queryClient.invalidateQueries({ queryKey: ["admin", "invitations"] });
  };
  const invite = useMutation({
    mutationFn: (id: string) => call(api.POST("/api/admin/access-requests/{id}/invite", { params: { path: { id } } })),
    // The result carries the link: it goes to the reveal's state, not the client-wide mutation cache.
    gcTime: 0,
    onSuccess: (view) => {
      done();
      setInvited(view);
    },
  });
  const decline = useMutation({
    mutationFn: (id: string) => call(api.POST("/api/admin/access-requests/{id}/decline", { params: { path: { id } } })),
    onSuccess: done,
  });

  if (invited) {
    return <InvitationReveal link={invited.link} mail={{ to: invited.email, name: invited.name }} onDone={() => setInvited(null)} />;
  }

  const items: DataItem[] = (requests.data?.requests ?? []).map((r) => ({
    id: r.id,
    icon: UserPlus,
    title: r.name,
    detail: (
      <>
        <span className="block break-all text-text-body">{r.email}</span>
        {r.message && <span className="mt-1 block whitespace-pre-wrap break-words text-text-body">{r.message}</span>}
      </>
    ),
    meta: t("admin.accessRequests.meta", { asked: date(r.createdAt), expires: date(r.expiresAt) }),
    searchText: `${r.email} ${r.message ?? ""}`,
    primaryAction: { label: t("admin.accessRequests.invite"), now: true, disabled: invite.isPending, onSelect: () => invite.mutate(r.id) },
    removal: {
      label: t("admin.accessRequests.decline"),
      question: t("admin.accessRequests.declineQuestion", { name: r.name }),
      consequence: t("admin.accessRequests.declineConsequence"),
      run: () => decline.mutate(r.id),
    },
  }));

  return (
    <>
      {requests.isError && <FormError>{errorText(requests.error)}</FormError>}
      {invite.isError && <FormError>{errorText(invite.error)}</FormError>}
      {decline.isError && <FormError>{errorText(decline.error)}</FormError>}
      {requests.data?.full && (
        <div role="status" className="mb-4 flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-4 text-text">
          <p>{t("admin.accessRequests.full", { count: Number(requests.data.dropped), n: Number(requests.data.dropped).toLocaleString(formatLocale()) })}</p>
          <div>
            <button type="button" onClick={() => setDecliningAll(true)} className={secondaryButtonClass}>
              {t("admin.accessRequests.declineAll")}
            </button>
          </div>
        </div>
      )}
      {requests.data && (
        <ListView title={t("admin.accessRequests.title")} things={t("admin.accessRequests.things")} items={items} empty={t("admin.accessRequests.empty")} />
      )}
      {decliningAll && <DeclineAllDialog onClose={() => setDecliningAll(false)} onDone={done} />}
    </>
  );
}

/** "Decline all open requests?": for a list filled by requests nobody would answer. Escape cancels. */
function DeclineAllDialog({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const declineAll = useMutation({
    mutationFn: () => call(api.POST("/api/admin/access-requests/decline-all")),
    onSuccess: () => {
      onDone();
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
          {t("admin.accessRequests.declineAllTitle")}
        </h2>
        <p className="text-text-body">{t("admin.accessRequests.declineAllText")}</p>
        {declineAll.isError && <FormError>{errorText(declineAll.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="button" disabled={declineAll.isPending} onClick={() => declineAll.mutate()} className={`${dangerButtonClass} flex-1`}>
            {t("admin.accessRequests.declineAllAction")}
          </button>
        </div>
      </div>
    </div>
  );
}
