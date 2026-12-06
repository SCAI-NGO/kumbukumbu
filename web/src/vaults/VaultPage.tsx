// SPDX-License-Identifier: AGPL-3.0-or-later
// A vault's page (UX package spec §11.4): what belongs to one vault, a tab each. Reached from the Vaults list, in the
// app's overview and in Settings › Vaults alike.
import { useQuery } from "@tanstack/react-query";
import { mirrors } from "eidolon-core/store/choice";
import { ChevronLeft, HardDrive, KeyRound, Plug } from "lucide-react";
import { useEffect, useId, useReducer, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { WriteActivity } from "../activity/ActivityPage";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { ownerLabel, useEmbeddingProviders, useVaults, type VaultView } from "../api/notes";
import { agentAccess } from "../api/paths";
import { storageText } from "../api/storage";
import { dangerButtonClass, dangerGhostButtonClass, FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { goneVault, useDiscreet } from "../discreet/state";
import { useOfflineCopy } from "../offline/copy";
import { chooseOffline } from "../offline/engines";
import { NEEDS_CONNECTION, useOffline } from "../offline/mode";
import { keepVault } from "../offline/onDevice";
import PropertiesOverview from "../queries/edit/PropertiesOverview";
import { isOver as connectionIsOver } from "../routes/Connections";
import { isOver } from "../routes/dates";
import { rightWord } from "../routes/rights";
import RouteTabs, { type RouteTab } from "../routes/settings/RouteTabs";
import { changes, Confirm, failureText } from "../routes/settings/DeviceCopies";
import { SharePanel } from "../shell/AccessList";
import DeleteVaultDialog from "../shell/DeleteVaultDialog";
import { canChangeModel, modelLabel, VaultModelDialog } from "../shell/EmbeddingsDialog";
import { LeaveVaultDialog } from "../shell/MemberPanel";
import { useOpenVault, vaultPageUrl, type VaultTab } from "./open";
import RekeyVaultDialog from "./RekeyVaultDialog";
import { peopleText, useOnDevice, useVaultBytes } from "./VaultsList";

const notesText = (n: number) => `${n.toLocaleString("en-GB")} ${n === 1 ? "note" : "notes"}`;
/** The page's accent action at its own width. */
const actionClass = primaryButtonClass.replace("min-h-12 w-full", "inline-flex min-h-11 flex-none items-center");

/** "3 notes · 2 MB · shared with 2 people", or a shared vault's owner. */
function summaryOf(vault: VaultView, bytes: number | undefined): string {
  const members = Number(vault.members ?? 0);
  return [
    vault.pending ? "Being re-encrypted" : notesText(Number(vault.notes)),
    bytes !== undefined && storageText(bytes),
    vault.owner != null ? `shared with you by ${ownerLabel(vault)}` : members > 0 && `shared with ${peopleText(members)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export default function VaultPage() {
  const { vault: name = "" } = useParams();
  const vaults = useVaults();
  const navigate = useNavigate();
  const openVault = useOpenVault();
  const { bytesOf } = useVaultBytes();
  const vault = vaults.data?.find((v) => v.name === name);
  // A vault hidden again goes with its page, and the dialogs on it: its name is on every line.
  useEffect(() => useDiscreet.subscribe((s) => goneVault(s, name) && navigate("/settings/vaults", { replace: true })), [name, navigate]);

  if (vaults.isError) return <FormError>{errorText(vaults.error)}</FormError>;
  if (!vaults.data) return <></>;
  // Deleted, left, renamed, hidden, or never hers: the list it came from.
  if (!vault) return <Navigate to="/settings/vaults" replace />;

  const own = vault.owner == null;
  const tab = (id: VaultTab, label: string, panel: () => ReactNode): RouteTab => ({ id, label, panel });
  const tabs: RouteTab[] = [
    tab("overview", "Overview", () => <OverviewTab vault={vault} own={own} />),
    ...(own ? [tab("sharing", "Sharing", () => <SharePanel vault={vault.name} />)] : []),
    tab("agents", "Agents", () => <AgentsTab vault={vault.name} />),
    tab("properties", "Properties", () => <PropertiesOverview vault={vault.name} />),
    // "Search", not "Semantic search": the tabs already fill the row where "On this device" wraps.
    ...(own ? [tab("search", "Search", () => <SearchTab vault={vault} />)] : []),
    tab("on-this-device", "On this device", () => <DeviceTab vault={vault} />),
    { ...tab("danger", "Danger", () => <DangerTab vault={vault} />), danger: true },
  ];

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link to="/settings/vaults" className="flex min-h-11 items-center gap-1 text-[0.875rem] text-text-body hover:text-text focus-visible:outline-2 focus-visible:outline-accent">
          <ChevronLeft size={16} aria-hidden />
          Vaults
        </Link>
        <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-[1.375rem] font-bold break-words text-text">{vault.name}</h2>
            <p className="text-[0.875rem] text-muted">{summaryOf(vault, bytesOf(vault))}</p>
          </div>
          <button type="button" onClick={() => openVault(vault.name)} className={actionClass}>
            Open vault
          </button>
        </div>
      </header>
      <RouteTabs label="Vault" base={vaultPageUrl(vault.name)} tabs={tabs} />
    </>
  );
}

/** Notes, Size and On this device as tiles, the vault's activity chart, and a line on each other tab. */
function OverviewTab({ vault, own }: { vault: VaultView; own: boolean }) {
  const { bytesOf } = useVaultBytes();
  const deviceOf = useOnDevice([vault]);
  const device = deviceOf(vault);
  const bytes = bytesOf(vault);
  const tiles: [string, string][] = [
    ["Notes", vault.pending ? "…" : Number(vault.notes).toLocaleString("en-GB")],
    ["Size", bytes === undefined ? (own ? "…" : "Counts against its owner") : storageText(bytes)],
    ["On this device", !device.kept ? "Online only" : device.here >= device.total ? "All" : `${device.here.toLocaleString("en-GB")} of ${device.total.toLocaleString("en-GB")}`],
  ];
  const pointers: [VaultTab, string, string][] = [
    ...(own ? [["sharing", "Sharing", "Who it is shared with, and invite links."] as [VaultTab, string, string]] : []),
    ["agents", "Agents", "The keys, apps and WebDAV shares that open it."],
    ["properties", "Properties", "The types its properties are read as."],
    ...(own ? [["search", "Search", "Which model finds its notes by meaning."] as [VaultTab, string, string]] : []),
    ["on-this-device", "On this device", "Whether this device keeps a copy for offline."],
    ["danger", "Danger", own ? "Re-encrypt or delete it." : "Leave it."],
  ];
  return (
    <>
      <ul aria-label={`${vault.name} at a glance`} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {tiles.map(([label, value]) => (
          <li key={label} className="flex flex-col gap-1 rounded-[12px] border border-line bg-surface p-4">
            <span className="font-mono text-[0.6875rem] tracking-[0.08em] text-muted uppercase">{label}</span>
            <span className="text-[1.25rem] font-medium text-text">{value}</span>
          </li>
        ))}
      </ul>
      <section aria-label="Activity" className="flex flex-col gap-2">
        <h2 className="text-[0.9375rem] font-medium text-text">Activity</h2>
        <WriteActivity vault={vault.name} />
      </section>
      <ul className="flex flex-col gap-2">
        {pointers.map(([to, label, text]) => (
          <li key={to} className="text-text-body">
            <Link to={vaultPageUrl(vault.name, to)} replace className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
              {label}
            </Link>
            {` · ${text}`}
          </li>
        ))}
      </ul>
    </>
  );
}


/** The keys, apps and WebDAV shares that open this vault now (spec §8), and the way to give one more. */
function AgentsTab({ vault }: { vault: string }) {
  const keys = useQuery({ queryKey: ["keys"], queryFn: () => call(api.GET("/api/keys")) });
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => call(api.GET("/api/connections")) });
  const shares = useQuery({ queryKey: ["dav-shares"], queryFn: () => call(api.GET("/api/dav-shares")) });
  const item = (id: string, icon: DataItem["icon"], title: string, kind: string, right: string): DataItem => ({ id, icon, title, meta: `${kind} · ${rightWord(right)}` });
  const items: DataItem[] = [
    ...(keys.data ?? []).filter((k) => !isOver(k) && k.vaults[vault]).map((k) => item(`key-${k.id}`, KeyRound, k.name, k.kind === "device" ? "Obsidian device" : "API key", k.vaults[vault])),
    ...(connections.data ?? []).filter((c) => !connectionIsOver(c) && c.vaults[vault]).map((c) => item(`app-${c.id}`, Plug, c.name, "App", c.vaults[vault])),
    ...(shares.data?.shares ?? []).filter((s) => !isOver(s) && s.vaults[vault]).map((s) => item(`dav-${s.id}`, HardDrive, s.label, "WebDAV share", s.vaults[vault])),
  ];
  const error = keys.error ?? connections.error ?? shares.error;
  const loaded = keys.data && connections.data && shares.data;
  return (
    <>
      {error && <FormError>{errorText(error)}</FormError>}
      <ListView
        title="Agents"
        things="agents"
        items={items}
        empty={loaded ? `No key, app or WebDAV share opens ${vault} yet.` : ""}
        action={
          <Link {...agentAccess(vault)} className={actionClass}>
            Give an agent access…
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
  const providers = useEmbeddingProviders();
  const [changing, setChanging] = useState(false);
  if (!vault.embeddings) return <p className="text-text-body">Search by meaning is off on this server: {vault.name} is found by words.</p>;
  const changeable = canChangeModel(vault, providers.data);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line p-4">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="font-medium text-text">Model</h3>
          <p className="text-[0.875rem] text-text-body">{modelLabel(vault.embeddings, providers.data)}</p>
        </div>
        {changeable && (
          <button type="button" onClick={() => setChanging(true)} className={secondaryButtonClass}>
            Change…
          </button>
        )}
      </div>
      {providers.data && !changeable && <p className="text-text-body">This server offers only its built-in model.</p>}
      {providers.isError && <FormError>{errorText(providers.error)}</FormError>}
      {changing && <VaultModelDialog vault={vault} onClose={() => setChanging(false)} />}
    </>
  );
}

/** Keep this vault on this device: the one place a vault is chosen (UX package spec §11.5); This device has the switch for new ones. */
function DeviceTab({ vault }: { vault: VaultView }) {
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
        Keep my notes on this device is off here. Turn it on in{" "}
        <Link to="/settings/this-device/offline" className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
          This device
        </Link>
        , then keep {vault.name} here.
      </p>
    );
  // Never a discreet vault (offline mode design §4.3), nor one still being set up.
  if (vault.discreet) return <p className="text-text-body">A discreet vault is never kept on a device.</p>;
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
        <span className="min-w-0 flex-1">Keep {vault.name} on this device</span>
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
        {!state.kept ? "Opens only while you're online" : state.here >= state.total ? `All ${notesText(state.total)} are here` : `${state.here.toLocaleString("en-GB")} of ${notesText(state.total)} are here so far`}
      </p>
      {error && <FormError>{error}</FormError>}
      {dropping !== null && (
        <Confirm
          title={`Stop keeping ${vault.name} here?`}
          text={`${changes(dropping)} in it haven't uploaded yet and will be lost.`}
          action="Stop keeping it"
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
  const [asking, setAsking] = useState<"rekey" | "delete" | "leave" | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const close = () => setAsking(null);
  if (vault.owner != null)
    return (
      <>
        <DangerRow
          title={`Leave ${vault.name}`}
          action={
            vault.membership && (
              <button type="button" onClick={() => setAsking("leave")} className={dangerGhostButtonClass}>
                Leave vault…
              </button>
            )
          }
        >
          You, and every key and app you gave it, lose access at once. What you wrote stays in the vault.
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
        title={`Re-encrypt ${vault.name}`}
        action={
          <button type="button" onClick={() => (setDone(null), setAsking("rekey"))} className={dangerGhostButtonClass}>
            Re-encrypt…
          </button>
        }
      >
        It gets a new key. API keys, connected apps and WebDAV shares with access to it lose it and need to be set up or reconnected.
      </DangerRow>
      <DangerRow
        title={`Delete ${vault.name}`}
        action={
          <button type="button" onClick={() => setAsking("delete")} className={`${dangerButtonClass} flex-none`}>
            Delete vault…
          </button>
        }
      >
        It goes for good, with every note in it, their history, the trash and the checkpoints. API keys and WebDAV shares keep their other vaults; one that had only this one is revoked.
      </DangerRow>
      {asking === "rekey" && <RekeyVaultDialog vault={vault.name} onDone={setDone} onClose={close} />}
      {asking === "delete" && <DeleteVaultDialog vault={vault.name} onClose={close} />}
    </>
  );
}
