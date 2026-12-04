// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/admin-client/src/routes/users/index.tsx)
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import { storageText } from "../../api/storage";
import type { components } from "../../api/schema";
import ConfirmTyped from "../../components/ConfirmTyped";
import { HardDrive, ShieldCheck, Trash2, UserCheck, UserRound, UserX } from "lucide-react";
import { FormError, inputClass, secondaryButtonClass } from "../../components/form";
import type { DataItem } from "../../components/list/items";
import ListView, { type Column } from "../../components/list/ListView";
import type { MenuItem } from "../../components/Menu";
import { useDialog } from "../../hooks/useDialog";
import SharedVaultsChoiceField, { defaultSharedVaultsChoice, type SharedVaultsChoice } from "../../components/SharedVaultsChoice";
import { useSession } from "../../state/session";
import { useIsAdmin } from "./AdminOnly";
import DeletionReceipt, { type Receipt } from "./DeletionReceipt";

type AdminUser = components["schemas"]["AdminUserView"];

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const date = (iso: string) => day.format(new Date(iso));
const roleText: Record<string, string> = { user: "User", admin: "Admin", primary_admin: "Primary admin" };

const GB = 1024 ** 3;

/** Where the README says how to set `Kumbu:Deletions:Path`. */
const deletionsHelp = "https://github.com/SCAI-NGO/kumbukumbu#privacy-requests";

type Dialog = { kind: "toggle" | "delete" | "promote" | "limit"; user: AdminUser };

/**
 * Everyone on the server, as metadata only: no note, no vault name. A table (UX package spec §10.5), as admins compare
 * users: by vaults, storage and when they were last active; everything done to one is in its ⋯.
 */
export default function Users() {
  const isAdmin = useIsAdmin() === true;
  const users = useQuery({ queryKey: ["admin", "users"], queryFn: () => call(api.GET("/api/admin/users")), enabled: isAdmin });
  const me = useSession((s) => s.user?.id);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // One receipt after the other: a repeat after a restore gives one per user.
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [repeating, setRepeating] = useState(false);
  const demote = useUpdate();
  const deletions = useQuery({
    queryKey: ["admin", "deletions"],
    queryFn: () => call(api.GET("/api/admin/deletions")),
    enabled: isAdmin,
  });
  const restored = deletions.data?.restored ?? [];

  const itemOf = (user: AdminUser): DataItem => {
    const self = user.id === me;
    const primary = user.role === "primary_admin";
    const makeAdmin = user.role !== "admin";
    const open = (kind: Dialog["kind"]) => () => setDialog({ kind, user });
    const actions: MenuItem[] = [
      // The primary admin's storage is set by the primary admin alone, as the server says.
      ...(!primary || self ? [{ label: "Set storage limit…", icon: HardDrive, group: "organise", onSelect: open("limit") }] : []),
      // Another admin can demote you; doing it to yourself by one click would lock you out of this page.
      ...(!primary && !(self && !makeAdmin)
        ? [
            makeAdmin
              ? { label: "Make admin…", icon: ShieldCheck, group: "organise", onSelect: open("promote") }
              : { label: "Make user", icon: UserRound, group: "organise", onSelect: () => demote.mutate({ id: user.id, body: { role: "user" } }) },
          ]
        : []),
      // The server refuses deactivating oneself; deleting is for any user but oneself (Settings → delete account) and the primary admin.
      ...(!primary && !self
        ? [
            { label: user.active ? "Deactivate…" : "Reactivate…", icon: user.active ? UserX : UserCheck, group: "danger", onSelect: open("toggle") },
            { label: "Delete for a privacy request…", icon: Trash2, group: "danger", danger: true, onSelect: open("delete") },
          ]
        : []),
    ];
    return {
      id: user.id,
      icon: { avatar: user.display },
      title: user.display,
      meta: `@${user.username}`,
      searchText: user.username,
      ...(user.active ? {} : { status: { label: "Deactivated", tone: "neutral" as const } }),
      sortKeys: {
        user: user.display.toLowerCase(),
        role: roleText[user.role] ?? user.role,
        vaults: Number(user.vaults),
        storage: Number(user.bytesStored),
        active: user.lastActiveAt ? new Date(user.lastActiveAt).getTime() : 0,
      },
      actions: actions.length > 0 ? actions : undefined,
    };
  };
  const byId = new Map((users.data ?? []).map((u) => [u.id, u]));
  const of = (item: DataItem) => byId.get(item.id)!;
  const columns: Column<DataItem>[] = [
    {
      key: "user",
      label: "User",
      sortable: true,
      render: (i) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-text">{i.title}</span>
          <span className="truncate text-[13px] text-muted">{i.meta}</span>
        </span>
      ),
    },
    { key: "role", label: "Role", sortable: true, render: (i) => <span className="text-text-body">{i.sortKeys!.role}</span> },
    { key: "vaults", label: "Vaults", sortable: true, render: (i) => <span className="text-text-body">{i.sortKeys!.vaults}</span> },
    { key: "storage", label: "Storage", sortable: true, render: (i) => <StorageFigure user={of(i)} /> },
    {
      key: "active",
      label: "Last active",
      sortable: true,
      render: (i) => <span className="text-text-body">{of(i).lastActiveAt ? date(of(i).lastActiveAt!) : "Never"}</span>,
    },
  ];

  return (
    <>
      {deletions.isError && <FormError>{errorText(deletions.error)}</FormError>}
      {deletions.data?.configured === false && (
        <div role="note" className="mb-4 flex flex-col gap-1 rounded-[12px] border border-warning/40 bg-warning/10 p-4 text-sm text-text">
          <p>The server keeps no list of deleted users outside the database, so a backup restore that brings one back won't be noticed.</p>
          <a href={deletionsHelp} target="_blank" rel="noreferrer" className="self-start text-accent-text underline underline-offset-[3px]">
            How to set it
          </a>
        </div>
      )}
      {restored.length > 0 && (
        <div role="status" className="mb-4 flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-4 text-text">
          <p>
            A backup restore brought back {restored.length} deleted user(s): {restored.map((u) => u.username).join(", ")}. Delete them again?
          </p>
          <div>
            <button type="button" onClick={() => setRepeating(true)} className={secondaryButtonClass}>
              Delete again…
            </button>
          </div>
        </div>
      )}
      {users.isError && <FormError>{errorText(users.error)}</FormError>}
      {demote.isError && <FormError>{errorText(demote.error)}</FormError>}
      {users.data && <ListView title="Users" things="users" items={users.data.map(itemOf)} columns={columns} empty="No users yet." />}
      {dialog?.kind === "toggle" && <ToggleDialog user={dialog.user} onClose={() => setDialog(null)} />}
      {dialog?.kind === "promote" && <PromoteDialog user={dialog.user} onClose={() => setDialog(null)} />}
      {dialog?.kind === "limit" && <StorageLimitDialog user={dialog.user} onClose={() => setDialog(null)} />}
      {dialog?.kind === "delete" && (
        <DeleteDialog
          user={dialog.user}
          onClose={() => setDialog(null)}
          onDeleted={(r) => {
            setDialog(null);
            setReceipts([r]);
          }}
        />
      )}
      {repeating && (
        <RepeatDialog
          count={restored.length}
          onClose={() => setRepeating(false)}
          onDeleted={(rs) => {
            setRepeating(false);
            setReceipts(rs);
          }}
        />
      )}
      {receipts.length > 0 && <DeletionReceipt key={receipts[0].userId} receipt={receipts[0]} onClose={() => setReceipts((rs) => rs.slice(1))} />}
    </>
  );
}

function useUpdate(onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: components["schemas"]["UpdateUserRequest"] }) =>
      call(api.PATCH("/api/admin/users/{id}", { params: { path: { id } }, body })),
    onSuccess: async () => {
      // A changed role may be the caller's own view of the world.
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["admin", "users"] }), queryClient.invalidateQueries({ queryKey: ["session"] })]);
      onDone?.();
    },
  });
}

/** "182 MB / 2 GB" with a small bar, red above 80 %, or the figure alone without a limit (WebDAV design §3.10). */
function StorageFigure({ user }: { user: AdminUser }) {
  const used = Number(user.bytesStored);
  const limit = user.limitBytes == null ? null : Number(user.limitBytes);
  if (limit == null) return <span className="text-text-body">{storageText(used)}</span>;
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  return (
    <span className="flex flex-col gap-1 text-text-body">
      <span>{`${storageText(used)} / ${storageText(limit)}`}</span>
      <span
        role="meter"
        aria-label="Storage used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 w-20 overflow-hidden rounded-full bg-line"
      >
        <span className={`block h-full ${percent > 80 ? "bg-danger" : "bg-accent"}`} style={{ width: `${percent}%` }} />
      </span>
    </span>
  );
}

type QuotaKind = "default" | "unlimited" | "custom";
const quotaKinds: readonly { value: QuotaKind; label: string }[] = [
  { value: "default", label: "The server's default" },
  { value: "unlimited", label: "Unlimited" },
  { value: "custom", label: "A size of its own" },
];

/**
 * The admin's override of a user's storage: the server's default, none, or a size in GB. A choice applies at once; a
 * size when Enter is pressed or the field is left.
 */
function StorageLimitDialog({ user, onClose }: { user: AdminUser; onClose(): void }) {
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const update = useUpdate();
  // An older server's row has no quota: it is the default then.
  const stored: QuotaKind = user.quota === "unlimited" || user.quota === "custom" ? user.quota : "default";
  const [kind, setKind] = useState<QuotaKind>(stored);
  const [gb, setGb] = useState(stored === "custom" && user.limitBytes != null ? String(Number((Number(user.limitBytes) / GB).toFixed(2))) : "");
  const [applied, setApplied] = useState(gb);
  const applySize = () => {
    const bytes = Math.round(Number(gb) * GB);
    if (gb.trim() === "" || !Number.isFinite(bytes) || bytes < 0 || gb === applied) return;
    setApplied(gb);
    update.mutate({ id: user.id, body: { quota: bytes } });
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5">
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          Storage limit of {user.display}
        </h2>
        <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="sr-only">Storage limit</legend>
          {quotaKinds.map((k) => (
            <label key={k.value} className="flex min-h-11 cursor-pointer items-center gap-2 text-text">
              <input
                type="radio"
                name={`${id}-kind`}
                value={k.value}
                checked={kind === k.value}
                onChange={() => {
                  setKind(k.value);
                  setApplied("");
                  if (k.value !== "custom") update.mutate({ id: user.id, body: { quota: k.value } });
                }}
                className="size-5 accent-accent"
              />
              {k.label}
            </label>
          ))}
        </fieldset>
        {kind === "custom" && (
          <span className="flex items-center gap-1.5">
            <input
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              aria-label="Limit in GB"
              value={gb}
              onChange={(e) => setGb(e.target.value)}
              onBlur={applySize}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                applySize();
              }}
              className={`${inputClass} w-28`}
            />
            <span className="text-sm text-text-body">GB</span>
          </span>
        )}
        {update.isError && <FormError>{errorText(update.error)}</FormError>}
        <button type="button" onClick={onClose} className={`${secondaryButtonClass} self-end`}>
          Done
        </button>
      </div>
    </div>
  );
}

function DeleteDialog({ user, onClose, onDeleted }: { user: AdminUser; onClose(): void; onDeleted(receipt: Receipt): void }) {
  const queryClient = useQueryClient();
  // The admin's own password, read through the closure: the mutation cache keeps no variables of it.
  const [password, setPassword] = useState("");
  const [choice, setChoice] = useState<SharedVaultsChoice>(defaultSharedVaultsChoice);
  // A count only: the admin never sees a vault's name.
  const shared = Number(user.sharedVaults);
  const remove = useMutation({
    mutationFn: () =>
      call(
        api.POST("/api/admin/users/{id}/delete", {
          params: { path: { id: user.id } },
          body: { password, confirm: user.username, ...(shared > 0 && { sharedVaults: choice }) },
        }),
      ),
    onSuccess: async (receipt) => {
      onDeleted(receipt);
      await queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
  });
  return (
    <ConfirmTyped
      title={`Delete ${user.display} for a privacy request?`}
      text="Before you go on: make sure the request really comes from this person, and answer within one month (GDPR Art. 12(3)). Their account goes for good, with every vault and note, the history, trash and checkpoints, their API keys and app connections. Nobody can bring it back. Backups are not reached."
      word={user.username}
      action="Delete"
      pending={remove.isPending}
      error={remove.isError ? errorText(remove.error) : null}
      onConfirm={() => remove.mutate()}
      onClose={onClose}
      password={password}
      onPasswordChange={setPassword}
    >
      {shared > 0 && (
        <SharedVaultsChoiceField
          legend="Their shared vaults"
          count={shared}
          intro={`${user.display} has ${shared === 1 ? "1 vault" : `${shared} vaults`} shared with others. One choice for ${shared === 1 ? "it" : "all of them"}.`}
          value={choice}
          onChange={setChoice}
        />
      )}
    </ConfirmTyped>
  );
}

/** After a restore: deletes again every user it brought back, with the admin's password (the list names them). */
function RepeatDialog({ count, onClose, onDeleted }: { count: number; onClose(): void; onDeleted(receipts: Receipt[]): void }) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const repeat = useMutation({
    mutationFn: () => call(api.POST("/api/admin/deletions/repeat", { body: { password } })),
    onSuccess: async (receipts) => {
      onDeleted(receipts);
      await queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
  });
  return (
    <ConfirmTyped
      title={`Delete ${count} restored user(s) again?`}
      text="They were deleted before, and a backup restore brought their accounts back. Everything of theirs goes again, for good, as the first time."
      action="Delete again"
      pending={repeat.isPending}
      error={repeat.isError ? errorText(repeat.error) : null}
      onConfirm={() => repeat.mutate()}
      onClose={onClose}
      password={password}
      onPasswordChange={setPassword}
    />
  );
}

/** Making someone an admin takes the admin's own password, as inviting one does: a stolen session alone can't. */
function PromoteDialog({ user, onClose }: { user: AdminUser; onClose(): void }) {
  const update = useUpdate(onClose);
  // Read through the closure, not passed as the mutation's variables, which the mutation cache would keep.
  const [password, setPassword] = useState("");
  return (
    <ConfirmTyped
      title={`Make ${user.display} an admin?`}
      text="An admin can invite, deactivate and delete accounts here. Your password confirms it."
      action="Make admin"
      pending={update.isPending}
      error={update.isError ? errorText(update.error) : null}
      onConfirm={() => update.mutate({ id: user.id, body: { role: "admin", password } })}
      onClose={onClose}
      password={password}
      onPasswordChange={setPassword}
    />
  );
}

function ToggleDialog({ user, onClose }: { user: AdminUser; onClose(): void }) {
  const update = useUpdate(onClose);
  const action = user.active ? "Deactivate" : "Reactivate";
  return (
    <ConfirmTyped
      title={`${action} ${user.display}?`}
      text={
        user.active
          ? "They are signed out at once and can't sign in until you reactivate them. Their notes stay. Offline copies on their devices are deleted when those devices next reach Kumbu², with any changes not uploaded yet; reactivating doesn't bring them back."
          : "They can sign in again."
      }
      word={user.username}
      action={action}
      pending={update.isPending}
      error={update.isError ? errorText(update.error) : null}
      onConfirm={() => update.mutate({ id: user.id, body: { active: !user.active } })}
      onClose={onClose}
    />
  );
}
