// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import type { components } from "../../api/schema";
import { FormError } from "../../components/form";
import type { DataItem } from "../../components/list/items";
import ListView from "../../components/list/ListView";
import { date } from "../dates";
import { useIsAdmin } from "./AdminOnly";
import InvitationReveal from "./InvitationReveal";

type Invited = components["schemas"]["AccessRequestInvitedView"];

export const accessRequestsKey = ["admin", "access-requests"] as const;

/** The open access requests, for the tab's count and its list. */
export function useAccessRequests(enabled: boolean) {
  return useQuery({ queryKey: accessRequestsKey, queryFn: () => call(api.GET("/api/admin/access-requests")), enabled });
}

/**
 * Settings › Admin › Access requests (access requests design §6): who asked for an account, oldest first, each answered
 * with **Invite** (an invitation link, shown once with a ready e-mail to send it in) or declined. Either way the request
 * is deleted; the person hears only from the admin.
 */
export default function AccessRequests() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isAdmin = useIsAdmin() === true;
  const requests = useAccessRequests(isAdmin);
  // The link lives here, in component state only, until the reveal is done.
  const [invited, setInvited] = useState<Invited | null>(null);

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

  const items: DataItem[] = (requests.data ?? []).map((r) => ({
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
      {requests.data && (
        <ListView title={t("admin.accessRequests.title")} things={t("admin.accessRequests.things")} items={items} empty={t("admin.accessRequests.empty")} />
      )}
    </>
  );
}
