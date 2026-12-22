// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/admin-client/src/routes/users/index.tsx)
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call, HttpError } from "../../api/client";
import { errorText } from "../../api/error-text";
import { storageText } from "../../api/storage";
import type { components } from "../../api/schema";
import ConfirmTyped from "../../components/ConfirmTyped";
import { AudioLines, Cpu, HardDrive, Server, ShieldCheck, ShieldOff, Trash2, UserCheck, UserRound, UserX } from "lucide-react";
import { FormError, inputClass, secondaryButtonClass } from "../../components/form";
import type { DataItem } from "../../components/list/items";
import ListView, { type Column } from "../../components/list/ListView";
import type { MenuItem } from "../../components/Menu";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import { date } from "../dates";
import SharedVaultsChoiceField, { defaultSharedVaultsChoice, type SharedVaultsChoice } from "../../components/SharedVaultsChoice";
import { useSession } from "../../state/session";
import { capabilities, useProvidersAdmin, useSaveUserProviders, useUserProviders, type Capability, type CapabilitySettings } from "../../providers/api";
import { useRemoveTwoFactor } from "../../twoFactor/api";
import { useStepUp } from "../../twoFactor/stepUp";
import { useIsAdmin } from "./AdminOnly";
import DeletionReceipt, { type Receipt } from "./DeletionReceipt";

type AdminUser = components["schemas"]["AdminUserView"];
type AdminVoice = components["schemas"]["AdminVoiceView"];
type VoiceQuota = components["schemas"]["AdminVoiceQuotaView"];

const roles = new Set(["user", "admin", "primary_admin"]);

const GB = 1024 ** 3;

type Dialog = { kind: "toggle" | "delete" | "promote" | "limit" | "voice" | "providers" | "webdav" | "twoFactor"; user: AdminUser };

/**
 * Everyone on the server, as metadata only: no note, no vault name. A table (UX package spec §10.5), as admins compare
 * users: by vaults, storage and when they were last active; everything done to one is in its ⋯.
 */
export default function Users() {
  const { t } = useTranslation();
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
  // Voice allowances exist only while voice runs on the operator's key; otherwise the server answers 404 and nothing shows.
  const voice = useQuery({
    queryKey: ["admin", "voice"],
    queryFn: async (): Promise<AdminVoice | null> => {
      try {
        return await call(api.GET("/api/admin/voice"));
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return null;
        throw e;
      }
    },
    enabled: isAdmin,
    retry: false,
  });
  const quotas = new Map((voice.data?.users ?? []).map((q) => [q.id, q]));
  // A person's picks and budgets, once server keys can serve (providers admin design §10), for each capability the page
  // sets up and the environment doesn't.
  const providers = useProvidersAdmin(isAdmin);
  const providerCaps = providers.data?.sealing ? capabilities.filter((cap) => !providers.data!.locked[cap]) : [];
  const providersOpen = providerCaps.length > 0;

  const itemOf = (user: AdminUser): DataItem => {
    const self = user.id === me;
    const primary = user.role === "primary_admin";
    const makeAdmin = user.role !== "admin";
    const open = (kind: Dialog["kind"]) => () => setDialog({ kind, user });
    const actions: MenuItem[] = [
      // The primary admin's storage is set by the primary admin alone, as the server says.
      ...(!primary || self ? [{ label: t("admin.users.setLimit"), icon: HardDrive, group: "organise", onSelect: open("limit") }] : []),
      // The same rule for voice allowances.
      ...(voice.data && quotas.has(user.id) && (!primary || self) ? [{ label: t("admin.users.setVoice"), icon: AudioLines, group: "organise", onSelect: open("voice") }] : []),
      ...(providersOpen && (!primary || self) ? [{ label: t("admin.users.setProviders"), icon: Cpu, group: "organise", onSelect: open("providers") }] : []),
      // Whether she may add a WebDAV drive, over the server's default (WebDAV drives design §3.1).
      ...(!primary || self ? [{ label: t("admin.users.setWebDav"), icon: Server, group: "organise", onSelect: open("webdav") }] : []),
      // Another admin can demote you; doing it to yourself by one click would lock you out of this page.
      ...(!primary && !(self && !makeAdmin)
        ? [
            makeAdmin
              ? { label: t("admin.users.makeAdminItem"), icon: ShieldCheck, group: "organise", onSelect: open("promote") }
              : { label: t("admin.users.makeUser"), icon: UserRound, group: "organise", onSelect: () => demote.mutate({ id: user.id, body: { role: "user" } }) },
          ]
        : []),
      // The server refuses deactivating oneself; deleting is for any user but oneself (Settings → delete account) and the primary admin.
      ...(!primary && !self
        ? [
            { label: user.active ? t("admin.users.deactivateItem") : t("admin.users.reactivateItem"), icon: user.active ? UserX : UserCheck, group: "danger", onSelect: open("toggle") },
            { label: t("admin.users.deleteItem"), icon: Trash2, group: "danger", danger: true, onSelect: open("delete") },
          ]
        : []),
      // For a lost phone with no recovery codes left; one's own goes in Settings. The server refuses the primary admin's
      // (L10-03): shown disabled, with why.
      ...(user.twoFactor && !self
        ? [
            {
              label: t("twoFactor.admin.remove"),
              icon: ShieldOff,
              group: "danger",
              onSelect: open("twoFactor"),
              ...(primary ? { disabled: true, title: t("twoFactor.admin.removePrimary") } : {}),
            },
          ]
        : []),
    ];
    return {
      id: user.id,
      icon: { avatar: user.display },
      title: user.display,
      meta: `@${user.username}`,
      searchText: user.username,
      ...(user.active ? {} : { status: { label: t("admin.users.deactivated"), tone: "neutral" as const } }),
      sortKeys: {
        user: user.display.toLowerCase(),
        role: roles.has(user.role) ? t(`admin.roles.${user.role as "primary_admin"}`) : user.role,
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
      label: t("admin.roles.user"),
      sortable: true,
      render: (i) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-text">{i.title}</span>
          <span className="truncate text-[0.8125rem] text-muted">{i.meta}</span>
        </span>
      ),
    },
    { key: "role", label: t("admin.users.role"), sortable: true, render: (i) => <span className="text-text-body">{i.sortKeys!.role}</span> },
    { key: "vaults", label: t("admin.users.vaults"), sortable: true, render: (i) => <span className="text-text-body">{i.sortKeys!.vaults}</span> },
    { key: "storage", label: t("admin.users.storage"), sortable: true, render: (i) => <StorageFigure user={of(i)} /> },
    {
      key: "twoFactor",
      label: t("twoFactor.admin.column"),
      render: (i) => (of(i).twoFactor ? <ShieldCheck size={18} aria-label={t("twoFactor.admin.on")} className="text-text-body" /> : <span className="text-muted">–</span>),
    },
    ...(voice.data ? [{ key: "voice", label: t("admin.users.voice"), render: (i: DataItem) => <VoiceFigure quota={quotas.get(i.id)} /> }] : []),
    {
      key: "active",
      label: t("admin.users.lastActive"),
      sortable: true,
      render: (i) => <span className="text-text-body">{of(i).lastActiveAt ? date(of(i).lastActiveAt!) : t("admin.users.never")}</span>,
    },
  ];

  return (
    <>
      {deletions.isError && <FormError>{errorText(deletions.error)}</FormError>}
      {restored.length > 0 && (
        <div role="status" className="mb-4 flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-4 text-text">
          <p>
            {t("admin.users.restored", {
              count: restored.length,
              n: restored.length.toLocaleString(formatLocale()),
              names: restored.map((u) => u.username).join(", "),
            })}
          </p>
          <div>
            <button type="button" onClick={() => setRepeating(true)} className={secondaryButtonClass}>
              {t("admin.users.deleteAgainItem")}
            </button>
          </div>
        </div>
      )}
      {users.isError && <FormError>{errorText(users.error)}</FormError>}
      {demote.isError && <FormError>{errorText(demote.error)}</FormError>}
      {users.data && <ListView title={t("admin.users.title")} things={t("admin.users.things")} items={users.data.map(itemOf)} columns={columns} empty={t("admin.users.empty")} />}
      {dialog?.kind === "toggle" && <ToggleDialog user={dialog.user} onClose={() => setDialog(null)} />}
      {dialog?.kind === "promote" && <PromoteDialog user={dialog.user} onClose={() => setDialog(null)} />}
      {dialog?.kind === "twoFactor" && <RemoveTwoFactorDialog user={dialog.user} onClose={() => setDialog(null)} />}
      {dialog?.kind === "limit" && <StorageLimitDialog user={dialog.user} onClose={() => setDialog(null)} />}
      {dialog?.kind === "webdav" && <MountDialog user={dialog.user} onClose={() => setDialog(null)} />}
      {dialog?.kind === "voice" && voice.data && quotas.has(dialog.user.id) && (
        <VoiceAllowanceDialog user={dialog.user} quota={quotas.get(dialog.user.id)!} defaults={voice.data} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "providers" && providersOpen && (
        <ProvidersDialog user={dialog.user} caps={providerCaps} settings={providers.data!.capabilities} onClose={() => setDialog(null)} />
      )}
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
  const { t } = useTranslation();
  const used = Number(user.bytesStored);
  const limit = user.limitBytes == null ? null : Number(user.limitBytes);
  if (limit == null) return <span className="text-text-body">{storageText(used)}</span>;
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  return (
    <span className="flex flex-col gap-1 text-text-body">
      <span>{`${storageText(used)} / ${storageText(limit)}`}</span>
      <span
        role="meter"
        aria-label={t("admin.users.storageUsed")}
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
// Each kind's label is admin.limit.<kind>.
const quotaKinds: readonly QuotaKind[] = ["default", "unlimited", "custom"];

/**
 * The admin's override of a user's storage: the server's default, none, or a size in GB. A choice applies at once; a
 * size when Enter is pressed or the field is left.
 */
function StorageLimitDialog({ user, onClose }: { user: AdminUser; onClose(): void }) {
  const { t } = useTranslation();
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
          {t("admin.limit.title", { name: user.display })}
        </h2>
        <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="sr-only">{t("admin.limit.legend")}</legend>
          {quotaKinds.map((k) => (
            <label key={k} className="flex min-h-11 cursor-pointer items-center gap-2 text-text">
              <input
                type="radio"
                name={`${id}-kind`}
                value={k}
                checked={kind === k}
                onChange={() => {
                  setKind(k);
                  setApplied("");
                  if (k !== "custom") update.mutate({ id: user.id, body: { quota: k } });
                }}
                className="size-5 accent-accent"
              />
              {t(`admin.limit.${k}`)}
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
              aria-label={t("admin.limit.inGb")}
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
            {/* i18n-ignore: a unit */}
            <span className="text-sm text-text-body">GB</span>
          </span>
        )}
        {update.isError && <FormError>{errorText(update.error)}</FormError>}
        <button type="button" onClick={onClose} className={`${secondaryButtonClass} self-end`}>
          {t("common.done")}
        </button>
      </div>
    </div>
  );
}

type MountChoice = "default" | "allowed" | "denied";
// Each choice's label is admin.webdav.<choice>; the server's value is null (its default), true or false.
const mountChoices: readonly [MountChoice, boolean | null][] = [
  ["default", null],
  ["allowed", true],
  ["denied", false],
];

/** The admin's override of whether a user may add a WebDAV drive: the server's default, or yes, or no. A choice applies at once. */
function MountDialog({ user, onClose }: { user: AdminUser; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const update = useUpdate();
  const override = user.webdavOverride;
  const [kind, setKind] = useState<MountChoice>(override == null ? "default" : override ? "allowed" : "denied");
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5">
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {t("admin.webdav.title", { name: user.display })}
        </h2>
        <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="sr-only">{t("admin.webdav.legend")}</legend>
          {mountChoices.map(([k, value]) => (
            <label key={k} className="flex min-h-11 cursor-pointer items-center gap-2 text-text">
              <input
                type="radio"
                name={`${id}-kind`}
                value={k}
                checked={kind === k}
                onChange={() => {
                  setKind(k);
                  update.mutate({ id: user.id, body: { mounts: { webdav: value } } });
                }}
                className="size-5 accent-accent"
              />
              {t(`admin.webdav.${k}`)}
            </label>
          ))}
        </fieldset>
        {update.isError && <FormError>{errorText(update.error)}</FormError>}
        <button type="button" onClick={onClose} className={`${secondaryButtonClass} self-end`}>
          {t("common.done")}
        </button>
      </div>
    </div>
  );
}

const minutesOf = (seconds: number | string) => Math.round(Number(seconds) / 60);

/** This month's reading and dictation of a user: "9,000 / 45,000 characters" over "5 / 60 min", or the use alone without a limit. */
function VoiceFigure({ quota }: { quota: VoiceQuota | undefined }) {
  const { t } = useTranslation();
  if (!quota) return null;
  const n = (value: number | string) => Number(value).toLocaleString(formatLocale());
  const used = n(quota.usedCharacters);
  const minutes = n(minutesOf(quota.usedSeconds));
  return (
    <span className="flex flex-col text-text-body">
      <span>
        {quota.charactersAllowed == null
          ? t("admin.voice.figureCharactersFree", { used })
          : t("admin.voice.figureCharacters", { used, allowed: n(quota.charactersAllowed) })}
      </span>
      <span>
        {quota.minutesAllowed == null
          ? t("admin.voice.figureMinutesFree", { used: minutes })
          : t("admin.voice.figureMinutes", { used: minutes, allowed: n(quota.minutesAllowed) })}
      </span>
    </span>
  );
}

type Allowance = "default" | "unlimited" | number;
const allowanceOf = (stored: string): Allowance => (stored === "default" || stored === "unlimited" ? stored : Number(stored));

/**
 * The admin's override of a user's voice allowances (voice spec, decision 11), as the storage limit's: for reading
 * (characters a month) and dictation (minutes a month) each the server's default, none, or an amount of its own. Both go
 * together, as the server takes them; a choice applies at once, an amount when Enter is pressed or the field is left.
 */
function VoiceAllowanceDialog({ user, quota, defaults, onClose }: { user: AdminUser; quota: VoiceQuota; defaults: AdminVoice; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const queryClient = useQueryClient();
  const [sent, setSent] = useState({ characters: allowanceOf(quota.characters), minutes: allowanceOf(quota.minutes) });
  const update = useMutation({
    mutationFn: (body: { characters: Allowance; minutes: Allowance }) =>
      call(api.PUT("/api/admin/voice/users/{id}", { params: { path: { id: user.id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "voice"] }),
  });
  const set = (which: "characters" | "minutes") => (value: Allowance) => {
    const next = { ...sent, [which]: value };
    setSent(next);
    update.mutate(next);
  };
  const n = (value: number | string) => Number(value).toLocaleString(formatLocale());
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {t("admin.voice.title", { name: user.display })}
        </h2>
        <AllowanceField
          legend={t("admin.voice.reading")}
          defaultLabel={t("admin.voice.default", {
            amount: defaults.defaultCharacters == null ? t("admin.voice.noLimit") : t("admin.voice.amountCharacters", { n: n(defaults.defaultCharacters) }),
          })}
          amountLabel={t("admin.voice.characters")}
          used={t("admin.voice.usedCharacters", { n: n(quota.usedCharacters) })}
          value={sent.characters}
          onChange={set("characters")}
        />
        <AllowanceField
          legend={t("admin.voice.dictation")}
          defaultLabel={t("admin.voice.default", {
            amount: defaults.defaultMinutes == null ? t("admin.voice.noLimit") : t("admin.voice.amountMinutes", { n: n(defaults.defaultMinutes) }),
          })}
          amountLabel={t("admin.voice.minutes")}
          used={t("admin.voice.usedMinutes", { n: n(minutesOf(quota.usedSeconds)) })}
          value={sent.minutes}
          onChange={set("minutes")}
        />
        {update.isError && <FormError>{errorText(update.error)}</FormError>}
        <button type="button" onClick={onClose} className={`${secondaryButtonClass} self-end`}>
          {t("common.done")}
        </button>
      </div>
    </div>
  );
}

const allowance = { unlimited: "admin.voice.unlimited", custom: "admin.voice.custom", none: "admin.voice.noLimit" } as const;

/** Per capability, the pick's sentence, the budget's legend, its unit, and the words for no limit and one of its own.
 * Semantic search's budget only warns the admin (providers admin design §6), so it is worded as a threshold, unless the
 * admin has budgets pause indexing. */
const personTexts = {
  embeddings: {
    picked: "admin.userProviders.pickedEmbeddings",
    budget: "admin.userProviders.budgetEmbeddings",
    amount: "admin.userProviders.warnAbove",
    amountOf: "admin.userProviders.amountTokens",
    unlimited: "admin.userProviders.noWarning",
    custom: "admin.userProviders.ownThreshold",
    none: "admin.userProviders.noWarningAmount",
  },
  llm: { picked: "admin.userProviders.picked", budget: "admin.userProviders.budget", amount: "admin.userProviders.tokens", amountOf: "admin.userProviders.amountTokens", ...allowance },
  read: { picked: "admin.userProviders.pickedRead", budget: "admin.userProviders.budgetRead", amount: "admin.voice.characters", amountOf: "admin.voice.amountCharacters", ...allowance },
  dictate: { picked: "admin.userProviders.pickedDictate", budget: "admin.userProviders.budgetDictate", amount: "admin.voice.minutes", amountOf: "admin.voice.amountMinutes", ...allowance },
} as const;

const pausingTexts = { ...personTexts.llm, picked: personTexts.embeddings.picked, budget: "admin.userProviders.budgetEmbeddingsPause" } as const;

/**
 * A person's external providers (providers admin design §10): per capability whether the server's keys serve them where
 * a connection serves people the admin picks, and their own monthly budget in the capability's unit over the server's
 * default. Each change applies at once, as voice allowances do. A pick sends the whole list, the others kept.
 */
function ProvidersDialog({
  user,
  caps,
  settings,
  onClose,
}: {
  user: AdminUser;
  caps: Capability[];
  settings: Record<Capability, CapabilitySettings>;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const stored = useUserProviders(user.id);
  const save = useSaveUserProviders(user.id);
  // What was last sent: two ticks in a row each keep the other, before the stored list is asked again.
  const [sentPicks, setSentPicks] = useState<Capability[] | null>(null);
  const picks = sentPicks ?? stored.data?.picks ?? [];
  const pick = (cap: Capability, on: boolean) => {
    const next = [...picks.filter((c) => c !== cap), ...(on ? [cap] : [])];
    setSentPicks(next);
    // A refused list isn't what is stored: the ticks show the stored list again.
    save.mutate({ picks: next }, { onError: () => setSentPicks(null) });
  };
  const n = (value: number) => value.toLocaleString(formatLocale());
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {t("admin.userProviders.title", { name: user.display })}
        </h2>
        {stored.isError && <FormError>{errorText(stored.error)}</FormError>}
        {stored.data &&
          caps.map((cap) => {
            const texts = cap === "embeddings" && settings.embeddings.pauseOverBudget ? pausingTexts : personTexts[cap];
            const budget = stored.data.budgets[cap];
            const defaultBudget = settings[cap].personBudget;
            return (
              <div key={cap} className="flex flex-col gap-1 border-t border-line pt-3 first-of-type:border-t-0 first-of-type:pt-0">
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-text">
                  <input type="checkbox" checked={picks.includes(cap)} onChange={(e) => pick(cap, e.target.checked)} className="size-5 shrink-0 accent-accent" />
                  {t(texts.picked)}
                </label>
                <AllowanceField
                  legend={t(texts.budget)}
                  defaultLabel={t("admin.voice.default", {
                    amount: defaultBudget == null ? t(texts.none) : t(texts.amountOf, { n: n(defaultBudget) }),
                  })}
                  unlimitedLabel={t(texts.unlimited)}
                  customLabel={t(texts.custom)}
                  amountLabel={t(texts.amount)}
                  value={budget == null ? "default" : budget === -1 ? "unlimited" : budget}
                  onChange={(value) => save.mutate({ budgets: { [cap]: value === "default" ? null : value === "unlimited" ? -1 : value } })}
                />
              </div>
            );
          })}
        {save.isError && <FormError>{errorText(save.error)}</FormError>}
        <button type="button" onClick={onClose} className={`${secondaryButtonClass} self-end`}>
          {t("common.done")}
        </button>
      </div>
    </div>
  );
}

/** One allowance: the server's default, unlimited, or a whole number of its own, with this month's use beneath if known.
 * A threshold that only warns passes its own words for the last two. */
function AllowanceField({
  legend,
  defaultLabel,
  unlimitedLabel,
  customLabel,
  amountLabel,
  used,
  value,
  onChange,
}: {
  legend: string;
  defaultLabel: string;
  unlimitedLabel?: string;
  customLabel?: string;
  amountLabel: string;
  used?: string;
  value: Allowance;
  onChange(value: Allowance): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [kind, setKind] = useState<QuotaKind>(typeof value === "number" ? "custom" : value);
  const [amount, setAmount] = useState(typeof value === "number" ? String(value) : "");
  const [applied, setApplied] = useState(amount);
  const invalid = amount.trim() !== "" && !(Number.isInteger(Number(amount)) && Number(amount) >= 0);
  const applyAmount = () => {
    const number = Number(amount);
    if (amount.trim() === "" || invalid || amount === applied) return;
    setApplied(amount);
    onChange(number);
  };
  const labels: Record<QuotaKind, string> = {
    default: defaultLabel,
    unlimited: unlimitedLabel ?? t("admin.voice.unlimited"),
    custom: customLabel ?? t("admin.voice.custom"),
  };
  return (
    <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
      <legend className="mb-1 font-medium text-text">{legend}</legend>
      {quotaKinds.map((k) => (
        <label key={k} className="flex min-h-11 cursor-pointer items-center gap-2 text-text">
          <input
            type="radio"
            name={`${id}-kind`}
            value={k}
            checked={kind === k}
            onChange={() => {
              setKind(k);
              setApplied("");
              if (k !== "custom") onChange(k);
            }}
            className="size-5 accent-accent"
          />
          {labels[k]}
        </label>
      ))}
      {kind === "custom" && (
        <input
          type="number"
          min={0}
          step={1}
          inputMode="numeric"
          aria-label={amountLabel}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onBlur={applyAmount}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            applyAmount();
          }}
          className={`${inputClass} w-36`}
        />
      )}
      {kind === "custom" && invalid && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {t("admin.providers.wholeNumber")}
        </p>
      )}
      {used && <p className="text-sm text-muted">{used}</p>}
    </fieldset>
  );
}

function DeleteDialog({ user, onClose, onDeleted }: { user: AdminUser; onClose(): void; onDeleted(receipt: Receipt): void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // The admin's own password or code, read through the closure: the mutation cache keeps no variables of it.
  const stepUp = useStepUp();
  const [choice, setChoice] = useState<SharedVaultsChoice>(defaultSharedVaultsChoice);
  // A count only: the admin never sees a vault's name.
  const shared = Number(user.sharedVaults);
  const remove = useMutation({
    mutationFn: () =>
      call(
        api.POST("/api/admin/users/{id}/delete", {
          params: { path: { id: user.id } },
          body: { ...stepUp.body, confirm: user.username, ...(shared > 0 && { sharedVaults: choice }) },
        }),
      ),
    onSuccess: async (receipt) => {
      onDeleted(receipt);
      await queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
  });
  return (
    <ConfirmTyped
      title={t("admin.delete.title", { name: user.display })}
      text={t("admin.delete.text")}
      word={user.username}
      action={t("admin.delete.action")}
      pending={remove.isPending}
      error={remove.isError ? errorText(remove.error) : null}
      onConfirm={() => remove.mutate()}
      onClose={onClose}
      stepUp={stepUp}
    >
      {shared > 0 && (
        <SharedVaultsChoiceField
          legend={t("admin.delete.shared")}
          count={shared}
          intro={t("admin.delete.sharedIntro", { count: shared, n: shared.toLocaleString(formatLocale()), name: user.display })}
          value={choice}
          onChange={setChoice}
        />
      )}
    </ConfirmTyped>
  );
}

/** After a restore: deletes again every user it brought back, with the admin's password (the list names them). */
function RepeatDialog({ count, onClose, onDeleted }: { count: number; onClose(): void; onDeleted(receipts: Receipt[]): void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const stepUp = useStepUp();
  const repeat = useMutation({
    mutationFn: () => call(api.POST("/api/admin/deletions/repeat", { body: stepUp.body })),
    onSuccess: async (receipts) => {
      onDeleted(receipts);
      await queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
  });
  return (
    <ConfirmTyped
      title={t("admin.repeat.title", { count, n: count.toLocaleString(formatLocale()) })}
      text={t("admin.repeat.text")}
      action={t("admin.repeat.action")}
      pending={repeat.isPending}
      error={repeat.isError ? errorText(repeat.error) : null}
      onConfirm={() => repeat.mutate()}
      onClose={onClose}
      stepUp={stepUp}
    />
  );
}

/** Making someone an admin takes the admin's own password, as inviting one does: a stolen session alone can't. */
function PromoteDialog({ user, onClose }: { user: AdminUser; onClose(): void }) {
  const { t } = useTranslation();
  const update = useUpdate(onClose);
  // Read through the closure, not passed as the mutation's variables, which the mutation cache would keep.
  const stepUp = useStepUp();
  return (
    <ConfirmTyped
      title={t("admin.promote.title", { name: user.display })}
      text={t("admin.promote.text")}
      action={t("admin.promote.action")}
      pending={update.isPending}
      error={update.isError ? errorText(update.error) : null}
      onConfirm={() => update.mutate({ id: user.id, body: { role: "admin", ...stepUp.body } })}
      onClose={onClose}
      stepUp={stepUp}
    />
  );
}

/** Removes a member's second factor, for a lost phone with no recovery codes left, with the admin's own password or code. */
function RemoveTwoFactorDialog({ user, onClose }: { user: AdminUser; onClose(): void }) {
  const { t } = useTranslation();
  const stepUp = useStepUp();
  const remove = useRemoveTwoFactor(user.id, () => stepUp.body);
  return (
    <ConfirmTyped
      title={t("twoFactor.admin.removeTitle", { name: user.display })}
      text={t("twoFactor.admin.removeText", { name: user.display })}
      action={t("twoFactor.admin.removeAction")}
      pending={remove.isPending}
      error={remove.isError ? errorText(remove.error) : null}
      onConfirm={() => remove.mutate(undefined, { onSuccess: onClose })}
      onClose={onClose}
      stepUp={stepUp}
    />
  );
}

function ToggleDialog({ user, onClose }: { user: AdminUser; onClose(): void }) {
  const { t } = useTranslation();
  const update = useUpdate(onClose);
  const toggle = user.active ? "deactivate" : "reactivate";
  return (
    <ConfirmTyped
      title={t(`admin.${toggle}.title`, { name: user.display })}
      text={t(`admin.${toggle}.text`)}
      word={user.username}
      action={t(`admin.${toggle}.action`)}
      pending={update.isPending}
      error={update.isError ? errorText(update.error) : null}
      onConfirm={() => update.mutate({ id: user.id, body: { active: !user.active } })}
      onClose={onClose}
    />
  );
}
