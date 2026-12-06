// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { errorText } from "../api/error-text";
import { agentAccess } from "../api/paths";
import { roles, useMembership, useMembershipChange, useRaiseToMaintain, useRekeyVault, useVaultAccess, withdrawnSentence, type Departure, type MemberAccess, type Role } from "../api/sharing";
import { FormError, inputClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { PasswordField } from "../components/PasswordField";
import { timeText } from "../components/Sheet";
import { useDialog } from "../hooks/useDialog";
import { maintainSentence } from "../routes/rights";
import { useSession } from "../state/session";
import ShareDialog from "./ShareDialog";

/** Write implies read (UX package spec §0.10). */
const roleLabels: Record<Role, string> = { read: "Read", write: "Write", maintain: "Maintain" };
const kindNames: Record<string, [string, string]> = { key: ["API key", "API keys"], connection: ["app", "apps"], share: ["WebDAV share", "WebDAV shares"] };

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const plural = (n: number, [one, many]: [string, string]) => `${n} ${n === 1 ? one : many}`;
/** "2 API keys and 1 app": what a member connected to this vault, by kind. */
function connected(member: MemberAccess): string {
  const counts = new Map<string, number>();
  for (const c of member.credentials) counts.set(c.kind, (counts.get(c.kind) ?? 0) + 1);
  const parts = [...counts].map(([kind, n]) => plural(n, kindNames[kind] ?? [kind, kind]));
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
/** "expires in 7 days", "expires today", or that it has expired. */
function expiry(at: string | null | undefined): string | null {
  if (!at) return null;
  const days = Math.ceil((new Date(at).getTime() - Date.now()) / 86_400_000);
  if (days < 0) return "expired";
  return days === 0 ? "expires today" : `expires in ${days === 1 ? "1 day" : `${days} days`}`;
}

/** The concept's sentence for the offer of a re-encryption (collab concept §10.5). */
function ReencryptWhy({ id, who }: { id: string; who: string }) {
  return (
    <p id={id} className="text-sm text-text-body">
      Only needed if {who} could get hold of an old backup of this server. It doesn't help if {who} can also change this server's database. Everyone's app
      connections and keys for this vault stop working and need to be set up again.
    </p>
  );
}

/**
 * Who left the vault since it was last re-encrypted: the owner is offered a re-encryption, as after a revoke (collab
 * design §6.4), and nothing runs unless she asks for it.
 */
function Departures({ vault, left, onDone }: { vault: string; left: Departure[]; onDone(message: string): void }) {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  const rekey = useRekeyVault(vault, password);
  const who = left.map((d) => d.label).join(" or ");
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2 rounded-[12px] border border-line bg-surface-2 p-3">
      <h3 id={`${id}-title`} className="font-medium break-words text-text">
        {left.map((d) => `${d.label} left ${vault} ${timeText(d.leftAt)}.`).join(" ")}
      </h3>
      <ReencryptWhy id={`${id}-why`} who={who} />
      {!asking ? (
        <button type="button" onClick={() => setAsking(true)} aria-describedby={`${id}-why`} className={`${secondaryButtonClass} self-start`}>
          Re-encrypt {vault}…
        </button>
      ) : (
        <form
          aria-busy={rekey.isPending}
          onSubmit={(e) => {
            e.preventDefault();
            if (password)
              rekey.mutate(undefined, {
                onSuccess: (view) => {
                  setPassword("");
                  onDone(`${vault} is re-encrypted.${withdrawnSentence(view)}`);
                },
              });
          }}
          className="flex flex-col gap-2"
        >
          <PasswordField label="Your password" value={password} onChange={setPassword} autoComplete="current-password" />
          {rekey.isPending && <p className="text-muted">Re-encrypting; this can take a while for a large vault.</p>}
          {rekey.isError && <FormError>{errorText(rekey.error)}</FormError>}
          <div className="flex gap-2">
            <button type="button" onClick={() => setAsking(false)} disabled={rekey.isPending} className={secondaryButtonClass}>
              Cancel
            </button>
            <button type="submit" disabled={!password || rekey.isPending} className={primaryButtonClass}>
              Re-encrypt vault
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Raising to maintain asks for the password each time, window open or not; cancelled, the role stays as it was. */
function MaintainDialog({ vault, member, onClose }: { vault: string; member: MemberAccess; onClose(): void }) {
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  // Read through the closure, not passed as the mutation's variables, which the mutation cache would keep.
  const [password, setPassword] = useState("");
  const raise = useRaiseToMaintain(vault, member.id, password);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <form
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-busy={raise.isPending}
        onSubmit={(e) => {
          e.preventDefault();
          if (password) raise.mutate(undefined, { onSuccess: onClose });
        }}
        className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold break-words text-text">
          Let {member.label} maintain {vault}?
        </h2>
        <p className="text-warning">{maintainSentence}</p>
        <PasswordField label="Your password" value={password} onChange={setPassword} autoComplete="current-password" />
        {raise.isError && <FormError>{errorText(raise.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            Cancel
          </button>
          <button type="submit" disabled={raise.isPending || !password} className={`${primaryButtonClass} flex-1`}>
            Raise to maintain
          </button>
        </div>
      </form>
    </div>
  );
}


/**
 * Whoever opened a link that asks for the owner's confirmation (collab design §4.2): the one place she sees a member's
 * username, highlighted at the top of Share (UX package spec §6), with Let in and Decline.
 */
function Waiting({ vault, member }: { vault: string; member: MemberAccess }) {
  const membership = useMembership(vault, member.id, true);
  const change = useMembershipChange(vault);
  const redeemer = membership.data?.redeemer;
  return (
    <li aria-label={member.label} className="flex flex-col gap-2 rounded-[12px] border border-accent/60 bg-surface-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 break-words text-text">
          {redeemer ? (
            <>
              <span className="font-mono">{redeemer.username}</span> ({redeemer.name}) opened your link “{member.label}”
            </>
          ) : (
            <>Someone opened your link “{member.label}”</>
          )}
        </p>
        <button type="button" onClick={() => change.mutate({ kind: "decline", id: member.id })} disabled={change.isPending} className={secondaryButtonClass}>
          Decline
        </button>
        <button
          type="button"
          onClick={() => change.mutate({ kind: "confirm", id: member.id })}
          disabled={!redeemer || change.isPending}
          className={`${primaryButtonClass} w-auto`}
        >
          Let in
        </button>
      </div>
      <p className="text-sm text-muted">Wants {roleLabels[member.role as Role] ?? member.role} access · waiting for your OK</p>
      {(membership.isError || change.isError) && <FormError>{errorText(membership.error ?? change.error)}</FormError>}
    </li>
  );
}

/** A member's role, applied as it is chosen; raising to maintain asks for the password first. */
function RoleSelect({ vault, member }: { vault: string; member: MemberAccess }) {
  const change = useMembershipChange(vault);
  const [raising, setRaising] = useState(false);
  const role = member.role as Role;
  return (
    <>
      <select
        aria-label={`Role of ${member.label}`}
        value={role}
        disabled={change.isPending}
        onChange={(e) => {
          const to = e.target.value as Role;
          if (to === "maintain") setRaising(true);
          else change.mutate({ kind: "role", id: member.id, role: to });
        }}
        title={role === "maintain" ? maintainSentence : undefined}
        className={`${inputClass} h-10 w-auto flex-none ${role === "maintain" ? "text-warning" : ""}`}
      >
        {roles.map((r) => (
          <option key={r} value={r}>
            {roleLabels[r]}
          </option>
        ))}
      </select>
      {change.isError && <FormError>{errorText(change.error)}</FormError>}
      {raising && <MaintainDialog vault={vault} member={member} onClose={() => setRaising(false)} />}
    </>
  );
}

/**
 * Share (UX package spec §6): the owner's view of who her vault is shared with. Create invite link… at the top; whoever
 * waits for her OK highlighted below it; then the people as rows, the owner first, each member with the role select that
 * applies at once and a quiet remove icon that asks in the row; the open links apart, under Pending. No Done: the changes
 * apply right away, ✕ closes.
 */
export default function AccessList({ vault, onClose }: { vault: string; onClose(): void }) {
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const access = useVaultAccess(vault, true);
  const all = access.data?.members ?? [];
  const people = 1 + all.filter((m) => m.status === "active").length;
  const pending = all.filter((m) => m.status === "pending").length;
  return (
    <div className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet flex max-h-full w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <header className="flex items-start gap-3">
          <h2 id={`${id}-title`} className="min-w-0 flex-1 text-[1.375rem] font-bold break-words text-text">
            Share {vault}
          </h2>
          {access.data && (
            <span className="pt-2 text-[0.875rem] text-muted">
              {plural(people, ["person", "people"])}
              {pending > 0 && ` · ${pending} pending`}
            </span>
          )}
          <button type="button" aria-label="Close" onClick={onClose} className="flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent">
            <X size={20} aria-hidden />
          </button>
        </header>
        <SharePanel vault={vault} onLeave={onClose} />
      </div>
    </div>
  );
}

/**
 * The Share list itself, in the Share dialog and on the vault page's Sharing tab (spec §11.4): Create invite link… on
 * top, whoever waits for her OK, the people, the open links, and who left. `onLeave` runs as a link leads elsewhere.
 */
export function SharePanel({ vault, onLeave }: { vault: string; onLeave?(): void }) {
  const access = useVaultAccess(vault, true);
  const queryClient = useQueryClient();
  const change = useMembershipChange(vault);
  const me = useSession((s) => s.user?.username);
  const [inviting, setInviting] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  // Who was removed here: the server lists those who left by themselves; a removal is offered its re-encryption here.
  const [removed, setRemoved] = useState<Departure[]>([]);
  const all = access.data?.members ?? [];
  const members = all.filter((m) => m.status === "active");
  const waiting = all.filter((m) => m.status === "pending" && !!m.redeemedAt);
  const invited = all.filter((m) => m.status === "pending" && !m.redeemedAt);
  const left = [...(access.data?.left ?? []), ...removed];

  const remove = (m: MemberAccess) =>
    change.mutate(
      { kind: "revoke", id: m.id },
      {
        onSuccess: () => {
          setDone(`${m.label}'s access is revoked.`);
          setRemoved((r) => [...r, { label: m.label, leftAt: new Date().toISOString() }]);
        },
      },
    );

  const items: DataItem[] = [
    { id: "owner", icon: { avatar: me ?? "?" }, title: `${me ?? "You"} (you)`, meta: "Created this vault", badge: <span className="flex-none px-2 text-[0.875rem] text-muted">Owner</span> },
    ...members.map(
      (m): DataItem => ({
        id: m.id,
        icon: { avatar: m.label },
        title: m.label,
        meta: [m.acceptedAt ? `Member since ${day.format(new Date(m.acceptedAt))}` : "Member", connected(m)].filter(Boolean).join(" · "),
        badge: <RoleSelect vault={vault} member={m} />,
        removal: {
          label: `Remove ${m.label}`,
          question: `Remove ${m.label} from ${vault}?`,
          consequence:
            m.credentials.length > 0
              ? `Their access ends now, and their ${connected(m)} for this vault stop working.`
              : "Their access ends now. Their notes stay in the vault.",
          run: () => remove(m),
        },
      }),
    ),
    ...invited.map(
      (m): DataItem => ({
        id: m.id,
        icon: { avatar: m.label },
        title: `Link “${m.label}”`,
        meta: [roleLabels[m.role as Role] ?? m.role, "not opened yet", expiry(m.expiresAt)].filter(Boolean).join(" · "),
        group: "Pending",
        badge: (
          <button
            type="button"
            aria-label={`Withdraw the link for ${m.label}`}
            title="Withdraw link"
            disabled={change.isPending}
            onClick={() => change.mutate({ kind: "withdraw", id: m.id })}
            className="flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X size={18} aria-hidden />
          </button>
        ),
      }),
    ),
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line pb-4">
        <p className="min-w-0 flex-1 text-text-body">Invite someone with a link that expires.</p>
        <button type="button" onClick={() => setInviting(true)} data-autofocus className={`${primaryButtonClass} w-auto`}>
          Create invite link…
        </button>
      </div>
      {access.isPending && <p className="text-muted">Looking up who has access…</p>}
      {access.isError && <FormError>{errorText(access.error)}</FormError>}
      {done && (
        <p role="status" className="text-text-body">
          {done}
        </p>
      )}
      {waiting.length > 0 && (
        <ul aria-label="Waiting for your OK" className="flex flex-col gap-2">
          {waiting.map((m) => (
            <Waiting key={m.id} vault={vault} member={m} />
          ))}
        </ul>
      )}
      {access.data && <ListView title="People" things="people" items={items} empty="" searchFrom={9} />}
      {change.isError && <FormError>{errorText(change.error)}</FormError>}
      {left.length > 0 && <Departures vault={vault} left={left} onDone={(text) => (setRemoved([]), setDone(text))} />}
      <p className="border-t border-line pt-3 text-sm text-muted">
        Changes apply right away. Agents connect via{" "}
        <Link {...agentAccess(vault)} onClick={onLeave} className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
          Agent access…
        </Link>
      </p>
      {inviting && (
        <ShareDialog
          vault={vault}
          onClose={() => {
            setInviting(false);
            // Someone may have opened the link meanwhile; the list behind the dialog was asked last when the link was made.
            void queryClient.invalidateQueries({ queryKey: ["vault-access", vault] });
          }}
        />
      )}
    </>
  );
}
