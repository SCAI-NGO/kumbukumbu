// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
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
import { formatLocale, i18n } from "../i18n/i18n";
import { maintainSentence } from "../routes/rights";
import { useSession } from "../state/session";
import ShareDialog from "./ShareDialog";

/** Write implies read (UX package spec §0.10). Each named `shell.share.role.<role>`. */
const roleLabel = (role: string) => ((["read", "write", "maintain"] as const).includes(role as Role) ? i18n.t(`shell.share.role.${role as Role}`) : role);
const kinds = ["key", "connection", "share"] as const;

const day = (at: string) => new Intl.DateTimeFormat(formatLocale(), { day: "numeric", month: "short" }).format(new Date(at));
const counted = (n: number, what: "people" | "key" | "connection" | "share") => i18n.t(`shell.access.count.${what}`, { count: n, n: n.toLocaleString(formatLocale()) });
/** "2 API keys and 1 app": what a member connected to this vault, by kind. */
function connected(member: MemberAccess): string {
  const counts = new Map<string, number>();
  for (const c of member.credentials) counts.set(c.kind, (counts.get(c.kind) ?? 0) + 1);
  const parts = [...counts].map(([kind, n]) => ((kinds as readonly string[]).includes(kind) ? counted(n, kind as (typeof kinds)[number]) : `${n} ${kind}`));
  return new Intl.ListFormat(formatLocale(), { type: "conjunction" }).format(parts);
}
/** "expires in 7 days", "expires today", or that it has expired. */
function expiry(at: string | null | undefined): string | null {
  if (!at) return null;
  const days = Math.ceil((new Date(at).getTime() - Date.now()) / 86_400_000);
  if (days < 0) return i18n.t("shell.access.expired");
  return days === 0 ? i18n.t("shell.access.expiresToday") : i18n.t("shell.access.expiresIn", { count: days, n: days.toLocaleString(formatLocale()) });
}

/** The concept's sentence for the offer of a re-encryption (collab concept §10.5). */
function ReencryptWhy({ id, who }: { id: string; who: string }) {
  const { t } = useTranslation();
  return (
    <p id={id} className="text-sm text-text-body">
      {t("shell.access.reencryptWhy", { who })}
    </p>
  );
}

/**
 * Who left the vault since it was last re-encrypted: the owner is offered a re-encryption, as after a revoke (collab
 * design §6.4), and nothing runs unless she asks for it.
 */
function Departures({ vault, left, onDone }: { vault: string; left: Departure[]; onDone(message: string): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  const rekey = useRekeyVault(vault, password);
  const who = new Intl.ListFormat(formatLocale(), { type: "disjunction" }).format(left.map((d) => d.label));
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2 rounded-[12px] border border-line bg-surface-2 p-3">
      <h3 id={`${id}-title`} className="font-medium break-words text-text">
        {left.map((d) => t("shell.access.left", { name: d.label, vault, when: timeText(d.leftAt) })).join(" ")}
      </h3>
      <ReencryptWhy id={`${id}-why`} who={who} />
      {!asking ? (
        <button type="button" onClick={() => setAsking(true)} aria-describedby={`${id}-why`} className={`${secondaryButtonClass} self-start`}>
          {t("shell.access.reencrypt", { vault })}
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
                  onDone(`${t("shell.access.reencrypted", { vault })}${withdrawnSentence(view)}`);
                },
              });
          }}
          className="flex flex-col gap-2"
        >
          <PasswordField label={t("shell.deleteVault.password")} value={password} onChange={setPassword} autoComplete="current-password" />
          {rekey.isPending && <p className="text-muted">{t("shell.access.reencrypting")}</p>}
          {rekey.isError && <FormError>{errorText(rekey.error)}</FormError>}
          <div className="flex gap-2">
            <button type="button" onClick={() => setAsking(false)} disabled={rekey.isPending} className={secondaryButtonClass}>
              {t("common.cancel")}
            </button>
            <button type="submit" disabled={!password || rekey.isPending} className={primaryButtonClass}>
              {t("shell.access.reencryptVault")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Raising to maintain asks for the password each time, window open or not; cancelled, the role stays as it was. */
function MaintainDialog({ vault, member, onClose }: { vault: string; member: MemberAccess; onClose(): void }) {
  const { t } = useTranslation();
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
          {t("shell.access.maintainTitle", { name: member.label, vault })}
        </h2>
        <p className="text-warning">{maintainSentence}</p>
        <PasswordField label={t("shell.deleteVault.password")} value={password} onChange={setPassword} autoComplete="current-password" />
        {raise.isError && <FormError>{errorText(raise.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={raise.isPending || !password} className={`${primaryButtonClass} flex-1`}>
            {t("shell.access.raise")}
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
  const { t } = useTranslation();
  const membership = useMembership(vault, member.id, true);
  const change = useMembershipChange(vault);
  const redeemer = membership.data?.redeemer;
  return (
    <li aria-label={member.label} className="flex flex-col gap-2 rounded-[12px] border border-accent/60 bg-surface-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 break-words text-text">
          {redeemer ? (
            <Trans i18nKey="shell.access.opened" values={{ username: redeemer.username, name: redeemer.name, link: member.label }} components={{ user: <span className="font-mono" /> }} />
          ) : (
            <>{t("shell.access.someoneOpened", { link: member.label })}</>
          )}
        </p>
        <button type="button" onClick={() => change.mutate({ kind: "decline", id: member.id })} disabled={change.isPending} className={secondaryButtonClass}>
          {t("shell.access.decline")}
        </button>
        <button
          type="button"
          onClick={() => change.mutate({ kind: "confirm", id: member.id })}
          disabled={!redeemer || change.isPending}
          className={`${primaryButtonClass} w-auto`}
        >
          {t("shell.access.letIn")}
        </button>
      </div>
      <p className="text-sm text-muted">{t("shell.access.wants", { role: roleLabel(member.role) })}</p>
      {(membership.isError || change.isError) && <FormError>{errorText(membership.error ?? change.error)}</FormError>}
    </li>
  );
}

/** A member's role, applied as it is chosen; raising to maintain asks for the password first. */
function RoleSelect({ vault, member }: { vault: string; member: MemberAccess }) {
  const { t } = useTranslation();
  const change = useMembershipChange(vault);
  const [raising, setRaising] = useState(false);
  const role = member.role as Role;
  return (
    <>
      <select
        aria-label={t("shell.access.roleOf", { name: member.label })}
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
            {roleLabel(r)}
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
  const { t } = useTranslation();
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
            {t("shell.access.title", { vault })}
          </h2>
          {access.data && (
            <span className="pt-2 text-[0.875rem] text-muted">
              {counted(people, "people")}
              {pending > 0 && ` · ${t("shell.access.pendingCount", { n: pending.toLocaleString(formatLocale()) })}`}
            </span>
          )}
          <button type="button" aria-label={t("common.close")} onClick={onClose} className="flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent">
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
  const { t } = useTranslation();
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
          setDone(t("shell.access.revoked", { name: m.label }));
          setRemoved((r) => [...r, { label: m.label, leftAt: new Date().toISOString() }]);
        },
      },
    );

  const items: DataItem[] = [
    { id: "owner", icon: { avatar: me ?? "?" }, title: t("shell.access.you", { name: me ?? t("shell.access.youName") }), meta: t("shell.access.created"), badge: <span className="flex-none px-2 text-[0.875rem] text-muted">{t("shell.member.level.owner")}</span> },
    ...members.map(
      (m): DataItem => ({
        id: m.id,
        icon: { avatar: m.label },
        title: m.label,
        meta: [m.acceptedAt ? t("shell.access.memberSince", { day: day(m.acceptedAt) }) : t("shell.access.member"), connected(m)].filter(Boolean).join(" · "),
        badge: <RoleSelect vault={vault} member={m} />,
        removal: {
          label: t("shell.access.remove", { name: m.label }),
          question: t("shell.access.removeQuestion", { name: m.label, vault }),
          consequence: m.credentials.length > 0 ? t("shell.access.removeWith", { connected: connected(m) }) : t("shell.access.removeNothing"),
          run: () => remove(m),
        },
      }),
    ),
    ...invited.map(
      (m): DataItem => ({
        id: m.id,
        icon: { avatar: m.label },
        title: t("shell.access.linkTitle", { name: m.label }),
        meta: [roleLabel(m.role), t("shell.access.notOpened"), expiry(m.expiresAt)].filter(Boolean).join(" · "),
        group: t("shell.access.pending"),
        badge: (
          <button
            type="button"
            aria-label={t("shell.access.withdrawFor", { name: m.label })}
            title={t("shell.access.withdraw")}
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
        <p className="min-w-0 flex-1 text-text-body">{t("shell.access.invite")}</p>
        <button type="button" onClick={() => setInviting(true)} data-autofocus className={`${primaryButtonClass} w-auto`}>
          {t("shell.access.createLink")}
        </button>
      </div>
      {access.isPending && <p className="text-muted">{t("shell.access.loading")}</p>}
      {access.isError && <FormError>{errorText(access.error)}</FormError>}
      {done && (
        <p role="status" className="text-text-body">
          {done}
        </p>
      )}
      {waiting.length > 0 && (
        <ul aria-label={t("shell.access.waiting")} className="flex flex-col gap-2">
          {waiting.map((m) => (
            <Waiting key={m.id} vault={vault} member={m} />
          ))}
        </ul>
      )}
      {access.data && <ListView title={t("shell.access.people")} things={t("shell.access.things")} items={items} empty="" searchFrom={9} />}
      {change.isError && <FormError>{errorText(change.error)}</FormError>}
      {left.length > 0 && <Departures vault={vault} left={left} onDone={(text) => (setRemoved([]), setDone(text))} />}
      <p className="border-t border-line pt-3 text-sm text-muted">
        {t("shell.access.changesApply")}{" "}
        <Link {...agentAccess(vault)} onClick={onLeave} className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
          {t("commands.vault.agent-access")}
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
