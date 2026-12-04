// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/admin-client/src/routes/invitations/index.tsx)
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import type { components } from "../../api/schema";
import { Ban, Ticket } from "lucide-react";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import type { DataItem } from "../../components/list/items";
import ListView from "../../components/list/ListView";
import { useDialog } from "../../hooks/useDialog";
import { useIsAdmin } from "./AdminOnly";
import InvitationReveal from "./InvitationReveal";
import NewInvitationDialog from "./NewInvitationDialog";

type Invitation = components["schemas"]["AdminInvitationView"];

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const date = (iso: string) => day.format(new Date(iso));
const DAY = 24 * 60 * 60 * 1000;

function expiresIn(iso: string) {
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / DAY);
  return days <= 1 ? "expires within a day" : `expires in ${days} days`;
}

/** What became of it, in one line: when it expires, or when and by whom it was used. */
function metaOf(i: Invitation, username: (id: string) => string | undefined) {
  if (i.state === "open") return `${expiresIn(i.expiresAt)} · created ${date(i.createdAt)}`;
  if (i.state === "used") {
    const by = i.usedBy && username(i.usedBy);
    return `used ${date(i.usedAt ?? i.createdAt)}${by ? ` by @${by}` : ""}`;
  }
  if (i.state === "revoked") return `revoked ${date(i.revokedAt ?? i.createdAt)}`;
  return `expired ${date(i.expiresAt)}`;
}

/** "2 used · 1 expired": what the collapsed history holds. */
function historyOf(archived: DataItem[]) {
  const counts = new Map<string, number>();
  for (const i of archived) counts.set(i.sortKeys!.state as string, (counts.get(i.sortKeys!.state as string) ?? 0) + 1);
  return ["used", "expired", "revoked"].flatMap((s) => (counts.get(s) ? [`${counts.get(s)} ${s}`] : [])).join(" · ");
}

/**
 * The invitations made so far, and the way to make another (UX package spec §10.5): open ones first, with when they
 * expire; the used, expired and revoked ones collapsed at the end. The note is the title, the role a badge.
 */
export default function Invitations() {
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
    title: i.note || (i.role === "admin" ? "Admin invitation" : "User invitation"),
    meta: metaOf(i, username),
    status: { label: i.role === "admin" ? "Admin" : "User", tone: "neutral" },
    archived: i.state !== "open",
    sortKeys: { state: i.state },
    actions: i.state === "open" ? [{ label: "Revoke…", icon: Ban, danger: true, onSelect: () => setRevoking(i) }] : undefined,
  }));

  return (
    <>
      {invitations.isError && <FormError>{errorText(invitations.error)}</FormError>}
      {invitations.data && (
        <ListView
          title="Invitations"
          things="invitations"
          items={items}
          empty="The invitations you make appear here, until they are used or expire."
          history={historyOf}
          action={
            <button type="button" onClick={() => setCreating(true)} className={secondaryButtonClass}>
              New invitation…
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
          Revoke this invitation?
        </h2>
        <p className="text-text-body">The link stops working at once. This can't be undone.</p>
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
