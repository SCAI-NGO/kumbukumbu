// SPDX-License-Identifier: AGPL-3.0-or-later
// A vault's page (UX package spec §11.4): what belongs to one vault, a tab each. Reached from the Vaults list, in the
// app's overview and in Settings › Vaults alike.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { mirrors } from "eidolon-core/store/choice";
import { ChevronLeft, HardDrive, KeyRound, Plug, SmilePlus } from "lucide-react";
import { useEffect, useId, useReducer, useState, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { WriteActivity } from "../activity/ActivityPage";
import { useAi } from "../ai/api";
import VaultAi from "../ai/VaultAi";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useSetVaultIcon, useVaultIcon } from "../api/vaultIcons";
import { isNotForAi, ownerLabel, useEmbeddingProviders, useVaults, vaultMark, type VaultView } from "../api/notes";
import VaultKindMark from "./VaultKindMark";
import { agentAccess } from "../api/paths";
import { storageText } from "../api/storage";
import { dangerButtonClass, dangerGhostButtonClass, FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { goneVault, useDiscreet } from "../discreet/state";
import EmojiPicker from "../emoji/EmojiPicker";
import { formatLocale, i18n } from "../i18n/i18n";
import { useOfflineCopy } from "../offline/copy";
import { chooseOffline } from "../offline/engines";
import { NEEDS_CONNECTION, useOffline } from "../offline/mode";
import { keepVault } from "../offline/onDevice";
import AgentTrust from "../proposals/AgentTrust";
import PropertiesOverview from "../queries/edit/PropertiesOverview";
import { isOver as connectionIsOver } from "../routes/Connections";
import { isOver } from "../routes/dates";
import { rightWord } from "../routes/rights";
import RouteTabs, { type RouteTab } from "../routes/settings/RouteTabs";
import { Confirm, failureText } from "../routes/settings/DeviceCopies";
import { SharePanel } from "../shell/AccessList";
import DeleteVaultDialog from "../shell/DeleteVaultDialog";
import { canChangeModel, modelLabel, NotForAiSign, VaultModelDialog } from "../shell/EmbeddingsDialog";
import { LeaveVaultDialog } from "../shell/MemberPanel";
import { useOpenVault, vaultPageUrl, type VaultTab } from "./open";
import RekeyVaultDialog from "./RekeyVaultDialog";
import { peopleText, queuedOf, renewsText, useOnDevice, useVaultBytes } from "./VaultsList";

const notesText = (n: number) => i18n.t("vaults.page.notes", { count: n, n: n.toLocaleString(formatLocale()) });
/** The page's accent action at its own width. */
/** Her icon for the vault, which opens the picker to change or remove it (vault icons design §2.4); without one, a sign to add it. */
function IconButton({ vault }: { vault: string }) {
  const { t } = useTranslation();
  const icon = useVaultIcon(vault);
  const setIcon = useSetVaultIcon();
  const [picking, setPicking] = useState(false);
  const offline = useOffline();
  return (
    <>
      <button
        type="button"
        aria-label={t("commands.vault.icon")}
        title={t("commands.vault.icon")}
        disabled={offline}
        onClick={() => setPicking(true)}
        className="flex size-12 flex-none items-center justify-center rounded-[12px] border border-line bg-surface text-[1.75rem] leading-none text-muted hover:bg-surface-2 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent"
      >
        {icon ?? <SmilePlus size={22} strokeWidth={1.8} aria-hidden />}
      </button>
      {picking && (
        <EmojiPicker
          title={t("emoji.vaultIcon", { vault })}
          onPick={(next) => setIcon.mutate({ vault, icon: next })}
          onRemove={icon ? () => setIcon.mutate({ vault, icon: null }) : undefined}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

const actionClass = primaryButtonClass.replace("min-h-12 w-full", "inline-flex min-h-11 flex-none items-center");

/** "3 notes · 2 MB · shared with 2 people", or a shared vault's owner. */
function summaryOf(vault: VaultView, bytes: number | undefined): string {
  const members = Number(vault.members ?? 0);
  return [
    vault.pending ? i18n.t("vaults.list.rekeying") : notesText(Number(vault.notes)),
    bytes !== undefined && storageText(bytes),
    vault.owner != null ? i18n.t("vaults.page.sharedBy", { owner: ownerLabel(vault) }) : members > 0 && i18n.t("vaults.page.sharedWith", { people: peopleText(members) }),
  ]
    .filter(Boolean)
    .join(" · ");
}

export default function VaultPage() {
  const { t } = useTranslation();
  const { vault: name = "" } = useParams();
  const vaults = useVaults();
  const navigate = useNavigate();
  const openVault = useOpenVault();
  const { bytesOf } = useVaultBytes();
  const ai = useAi().data;
  const vault = vaults.data?.find((v) => v.name === name);
  // A vault hidden again goes with its page, and the dialogs on it: its name is on every line.
  useEffect(() => useDiscreet.subscribe((s) => goneVault(s, name) && navigate("/settings/vaults", { replace: true })), [name, navigate]);

  if (vaults.isError) return <FormError>{errorText(vaults.error)}</FormError>;
  if (!vaults.data) return <></>;
  // Deleted, left, renamed, hidden, or never hers: the list it came from.
  if (!vault) return <Navigate to="/settings/vaults" replace />;

  const own = vault.owner == null;
  const tab = (id: VaultTab, panel: () => ReactNode): RouteTab => ({ id, label: t(`vaults.page.tabs.${id}`), panel });
  const tabs: RouteTab[] = [
    tab("overview", () => <OverviewTab vault={vault} own={own} ai={!!ai} />),
    ...(own ? [tab("sharing", () => <SharePanel vault={vault.name} />)] : []),
    tab("agents", () => <AgentsTab vault={vault} />),
    // Only where the server offers AI actions (more AI providers spec §5).
    ...(ai ? [tab("ai", () => <VaultAi vault={vault.name} info={ai} />)] : []),
    tab("properties", () => <PropertiesOverview vault={vault.name} />),
    // "Search", not "Semantic search": the tabs already fill the row where "On this device" wraps.
    ...(own ? [tab("search", () => <SearchTab vault={vault} />)] : []),
    tab("on-this-device", () => <DeviceTab vault={vault} />),
    { ...tab("danger", () => <DangerTab vault={vault} />), danger: true },
  ];

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link to="/settings/vaults" className="flex min-h-11 items-center gap-1 text-[0.875rem] text-text-body hover:text-text focus-visible:outline-2 focus-visible:outline-accent">
          <ChevronLeft size={16} aria-hidden />
          {t("vaults.page.back")}
        </Link>
        <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-4 gap-y-2">
          <IconButton vault={vault.name} />
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-[1.375rem] font-bold break-words text-text">
              <span className="min-w-0">{vault.name}</span>
              <VaultKindMark mark={vaultMark(vault)} adult={vault.adult} size={18} />
            </h2>
            <p className="text-[0.875rem] text-muted">{summaryOf(vault, bytesOf(vault))}</p>
          </div>
          <button type="button" onClick={() => openVault(vault.name)} className={actionClass}>
            {t("vaults.page.open")}
          </button>
        </div>
      </header>
      <RouteTabs label={t("vaults.page.tabsLabel")} base={vaultPageUrl(vault.name)} tabs={tabs} />
    </>
  );
}

/** Notes, Size and On this device as tiles, the vault's activity chart, and a line on each other tab. */
function OverviewTab({ vault, own, ai }: { vault: VaultView; own: boolean; ai: boolean }) {
  const { t } = useTranslation();
  const { bytesOf } = useVaultBytes();
  const deviceOf = useOnDevice([vault]);
  const device = deviceOf(vault);
  const bytes = bytesOf(vault);
  const tiles: [string, string][] = [
    [t("vaults.list.notes"), vault.pending ? "…" : Number(vault.notes).toLocaleString(formatLocale())],
    [t("vaults.list.size"), bytes === undefined ? (own ? "…" : t("vaults.page.countsAgainstOwner")) : storageText(bytes)],
    [
      t("vaults.list.device"),
      !device.kept
        ? t("vaults.page.onlineOnly")
        : device.here >= device.total
          ? t("vaults.page.all")
          : t("vaults.page.someOf", { here: device.here.toLocaleString(formatLocale()), total: device.total.toLocaleString(formatLocale()) }),
    ],
  ];
  const pointers: [VaultTab, string][] = [
    ...(own ? [["sharing", t("vaults.page.pointers.sharing")] as [VaultTab, string]] : []),
    ["agents", t("vaults.page.pointers.agents")],
    ...(ai ? [["ai", t("vaults.page.pointers.ai")] as [VaultTab, string]] : []),
    ["properties", t("vaults.page.pointers.properties")],
    ...(own ? [["search", t("vaults.page.pointers.search")] as [VaultTab, string]] : []),
    ["on-this-device", t("vaults.page.pointers.device")],
    ["danger", own ? t("vaults.page.pointers.dangerOwn") : t("vaults.page.pointers.dangerShared")],
  ];
  return (
    <>
      <ul aria-label={t("vaults.page.glance", { vault: vault.name })} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {tiles.map(([label, value]) => (
          <li key={label} className="flex flex-col gap-1 rounded-[12px] border border-line bg-surface p-4">
            <span className="font-mono text-[0.6875rem] tracking-[0.08em] text-muted uppercase">{label}</span>
            <span className="text-[1.25rem] font-medium text-text">{value}</span>
          </li>
        ))}
      </ul>
      <section aria-label={t("vaults.page.activity")} className="flex flex-col gap-2">
        <h2 className="text-[0.9375rem] font-medium text-text">{t("vaults.page.activity")}</h2>
        <WriteActivity vault={vault.name} />
      </section>
      <ul className="flex flex-col gap-2">
        {pointers.map(([to, text]) => (
          <li key={to} className="text-text-body">
            <Link to={vaultPageUrl(vault.name, to)} replace className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
              {t(`vaults.page.tabs.${to}`)}
            </Link>
            {` · ${text}`}
          </li>
        ))}
      </ul>
    </>
  );
}


/**
 * Not for AI (ADR 0144): the owner marks her vault for everyone who reaches it, which agents see; a member marks a vault
 * shared with her for herself alone, which only warns her. The owner's mark is shown to members, not theirs to clear.
 */
function NotForAiSwitch({ vault }: { vault: VaultView }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const own = vault.owner == null;
  const byOwner = !own && vault.notForAi === true;
  const checked = own ? vault.notForAi === true : byOwner || vault.notForAiMine === true;
  const mark = useMutation({
    mutationFn: (notForAi: boolean) => call(api.PUT("/api/vaults/{vault}/not-for-ai", { params: { path: { vault: vault.name } }, body: { notForAi } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["vaults"] }),
  });
  const hint = own
    ? t("vaults.page.notForAi.ownHint", { vault: vault.name })
    : byOwner
      ? t("vaults.page.notForAi.byOwner", { vault: vault.name, owner: ownerLabel(vault) })
      : t("vaults.page.notForAi.mineHint", { vault: vault.name });
  return (
    <div className="flex flex-col gap-1 rounded-[12px] border border-line p-4">
      <label className="flex min-h-11 items-center gap-3 text-text">
        <span className="min-w-0 flex-1 font-medium">{own || byOwner ? t("vaults.page.notForAi.label") : t("vaults.page.notForAi.mine")}</span>
        <input
          type="checkbox"
          role="switch"
          aria-describedby={id}
          checked={mark.isPending ? mark.variables : checked}
          disabled={byOwner || mark.isPending}
          onChange={(e) => mark.mutate(e.target.checked)}
          className="size-5 shrink-0 accent-warning disabled:opacity-40"
        />
      </label>
      <p id={id} className="text-[0.875rem] text-text-body">
        {hint}
      </p>
      {mark.isError && <FormError>{errorText(mark.error)}</FormError>}
    </div>
  );
}

/** The keys, apps and WebDAV shares that open this vault now (spec §8), and the way to give one more. */
function AgentsTab({ vault: view }: { vault: VaultView }) {
  const vault = view.name;
  const { t } = useTranslation();
  const keys = useQuery({ queryKey: ["keys"], queryFn: () => call(api.GET("/api/keys")) });
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => call(api.GET("/api/connections")) });
  const shares = useQuery({ queryKey: ["dav-shares"], queryFn: () => call(api.GET("/api/dav-shares")) });
  const item = (id: string, icon: DataItem["icon"], title: string, kind: string, right: string): DataItem => ({ id, icon, title, meta: `${kind} · ${rightWord(right)}` });
  const items: DataItem[] = [
    ...(keys.data ?? []).filter((k) => !isOver(k) && k.vaults[vault]).map((k) => item(`key-${k.id}`, KeyRound, k.name, k.kind === "device" ? t("routes.keys.device") : t("routes.keyReveal.key"), k.vaults[vault])),
    ...(connections.data ?? []).filter((c) => !connectionIsOver(c) && c.vaults[vault]).map((c) => item(`app-${c.id}`, Plug, c.name, t("routes.newAccess.app.label"), c.vaults[vault])),
    ...(shares.data?.shares ?? []).filter((s) => !isOver(s) && s.vaults[vault]).map((s) => item(`dav-${s.id}`, HardDrive, s.label, t("vaults.page.webdavShare"), s.vaults[vault])),
  ];
  const error = keys.error ?? connections.error ?? shares.error;
  const loaded = keys.data && connections.data && shares.data;
  return (
    <>
      <NotForAiSwitch vault={view} />
      <AgentTrust vault={vault} />
      {error && <FormError>{errorText(error)}</FormError>}
      <ListView
        title={t("vaults.page.tabs.agents")}
        things={t("vaults.page.agents")}
        items={items}
        empty={loaded ? t("vaults.page.noAgents", { vault }) : ""}
        action={
          <Link {...agentAccess(vault)} className={actionClass}>
            {t("vaults.page.giveAccess")}
          </Link>
        }
      />
    </>
  );
}

/**
 * Which model finds the vault's notes by meaning, and the change of it with the dialog of the vault's ⋯ menu, "Semantic
 * search…": one place per vault setting, its page, besides the menu's shortcut.
 */
function SearchTab({ vault }: { vault: VaultView }) {
  const { t } = useTranslation();
  const providers = useEmbeddingProviders();
  const [changing, setChanging] = useState(false);
  if (!vault.embeddings) return <p className="text-text-body">{t("vaults.page.searchOff", { vault: vault.name })}</p>;
  const changeable = canChangeModel(vault, providers.data);
  const queued = queuedOf(vault);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line p-4">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="font-medium text-text">{t("vaults.page.model")}</h3>
          <p className="text-[0.875rem] text-text-body">
            {modelLabel(vault.embeddings, providers.data)}
            {isNotForAi(vault) && providers.data?.find((p) => p.name === vault.embeddings)?.external && (
              <NotForAiSign vault={vault.name} provider={modelLabel(vault.embeddings, providers.data)} />
            )}
          </p>
          {queued > 0 && (
            <p role="status" className="text-[0.875rem] text-muted">
              {vault.indexingHeld === "budget"
                ? t("vaults.page.heldBudget", { n: queued.toLocaleString(formatLocale()), date: renewsText(vault) })
                : vault.indexingHeld === "rate"
                  ? t("vaults.page.heldRate", { n: queued.toLocaleString(formatLocale()) })
                  : t("vaults.page.embedding", { count: queued, n: queued.toLocaleString(formatLocale()) })}
            </p>
          )}
        </div>
        {changeable && (
          <button type="button" onClick={() => setChanging(true)} className={secondaryButtonClass}>
            {t("vaults.page.change")}
          </button>
        )}
      </div>
      {providers.data && !changeable && <p className="text-text-body">{t("vaults.page.builtInOnly")}</p>}
      {providers.isError && <FormError>{errorText(providers.error)}</FormError>}
      {changing && <VaultModelDialog vault={vault} onClose={() => setChanging(false)} />}
    </>
  );
}

/** Keep this vault on this device: the one place a vault is chosen (UX package spec §11.5); This device has the switch for new ones. */
function DeviceTab({ vault }: { vault: VaultView }) {
  const { t } = useTranslation();
  const mirror = useOfflineCopy((s) => s.mirror);
  const offline = useOffline();
  const deviceOf = useOnDevice([vault]);
  const [, shown] = useReducer((n: number) => n + 1, 0);
  const [dropping, setDropping] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const open = mirror !== null && !mirror.locked ? mirror : null;
  if (!open)
    return (
      <p className="text-text-body">
        <Trans
          i18nKey="vaults.page.copyOff"
          values={{ vault: vault.name }}
          components={{
            page: <Link to="/settings/this-device/offline" className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent" />,
          }}
        />
      </p>
    );
  // Never a discreet vault (offline mode design §4.3), nor one still being set up.
  if (vault.discreet) return <p className="text-text-body">{t("vaults.page.discreet")}</p>;
  const kept = mirrors(open.choice, vault.id);
  const state = deviceOf(vault);
  const set = (keep: boolean) => {
    const waiting = open.vault(vault.id)?.waiting() ?? 0;
    if (!keep && waiting > 0 && dropping === null) return setDropping(waiting);
    setDropping(null);
    void chooseOffline(open, (c) => keepVault(c, vault.id, keep))
      .catch((e: unknown) => setError(failureText(e)))
      .finally(shown);
  };
  return (
    <>
      <label className="flex min-h-11 items-center gap-3 text-text">
        <span className="min-w-0 flex-1">{t("vaults.page.keep", { vault: vault.name })}</span>
        <input
          type="checkbox"
          role="switch"
          aria-describedby={id}
          checked={kept}
          disabled={offline || vault.pending}
          title={offline ? NEEDS_CONNECTION : undefined}
          onChange={(e) => set(e.target.checked)}
          className="size-5 shrink-0 accent-accent disabled:opacity-40"
        />
      </label>
      <p id={id} className="text-text-body">
        {!state.kept
          ? t("vaults.page.onlineHint")
          : state.here >= state.total
            ? t("vaults.page.allHere", { count: state.total, n: state.total.toLocaleString(formatLocale()) })
            : t("vaults.page.someHere", { count: state.total, n: state.total.toLocaleString(formatLocale()), here: state.here.toLocaleString(formatLocale()) })}
      </p>
      {error && <FormError>{error}</FormError>}
      {dropping !== null && (
        <Confirm
          title={t("vaults.page.stopTitle", { vault: vault.name })}
          text={t("vaults.page.stopText", { count: dropping, n: dropping.toLocaleString(formatLocale()) })}
          action={t("vaults.page.stopAction")}
          busy={false}
          error={null}
          onConfirm={() => set(false)}
          onClose={() => setDropping(null)}
        />
      )}
    </>
  );
}

/** A destructive row: what it does, in a red border, and the one button that asks. */
function DangerRow({ title, children, action }: { title: string; children: ReactNode; action: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-wrap items-center gap-3 rounded-[12px] border border-danger/60 p-4">
      <div className="min-w-0 flex-1 basis-64">
        <h3 id={id} className="font-medium break-words text-text">
          {title}
        </h3>
        <p className="text-[0.875rem] text-text-body">{children}</p>
      </div>
      {action}
    </div>
  );
}

/** Re-encrypt and Delete for her own vault (spec §5); Leave for one shared with her. */
function DangerTab({ vault }: { vault: VaultView }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState<"rekey" | "delete" | "leave" | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const close = () => setAsking(null);
  if (vault.owner != null)
    return (
      <>
        <DangerRow
          title={t("vaults.page.leaveTitle", { vault: vault.name })}
          action={
            vault.membership && (
              <button type="button" onClick={() => setAsking("leave")} className={dangerGhostButtonClass}>
                {t("vaults.page.leaveButton")}
              </button>
            )
          }
        >
          {t("vaults.page.leaveText")}
        </DangerRow>
        {asking === "leave" && vault.membership && <LeaveVaultDialog vault={vault.name} membership={vault.membership} onClose={close} />}
      </>
    );
  return (
    <>
      {done && (
        <p role="status" className="text-text">
          {done}
        </p>
      )}
      <DangerRow
        title={t("vaults.page.rekeyTitle", { vault: vault.name })}
        action={
          <button type="button" onClick={() => (setDone(null), setAsking("rekey"))} className={dangerGhostButtonClass}>
            {t("vaults.page.rekeyButton")}
          </button>
        }
      >
        {t("vaults.page.rekeyText")}
      </DangerRow>
      <DangerRow
        title={t("vaults.page.deleteTitle", { vault: vault.name })}
        action={
          <button type="button" onClick={() => setAsking("delete")} className={`${dangerButtonClass} flex-none`}>
            {t("vaults.page.deleteButton")}
          </button>
        }
      >
        {t("vaults.page.deleteText")}
      </DangerRow>
      {asking === "rekey" && <RekeyVaultDialog vault={vault.name} onDone={setDone} onClose={close} />}
      {asking === "delete" && <DeleteVaultDialog vault={vault.name} onClose={close} />}
    </>
  );
}
