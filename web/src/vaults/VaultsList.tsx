// SPDX-License-Identifier: AGPL-3.0-or-later
import { Star } from "lucide-react";
import { useEffect, useId, useReducer, useState } from "react";
import { useNavigate } from "react-router-dom";
import { errorText } from "../api/error-text";
import { useFavourites } from "../api/favourites";
import { ownerLabel, useVaults, type VaultView } from "../api/notes";
import { storageText, useAccountStorage } from "../api/storage";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView, { type Column } from "../components/list/ListView";
import PinDialog from "../discreet/PinDialog";
import { useOfflineCopy } from "../offline/copy";
import { useOffline } from "../offline/mode";
import { onDevice, onDeviceText, type OnDevice } from "../offline/onDevice";
import NewVaultDialog from "../shell/NewVaultDialog";
import { useEditor } from "../state/editor";
import { useOpenVault, vaultPageUrl } from "./open";

/** Why her total is what it is: the storage explanation, as a tooltip on the total (UX package spec §11.4). */
export const storageWhy =
  "Your vaults count with their history, trash and files. Vaults you share count against you, whoever writes in them. Vaults shared with you count against their owner.";

export const peopleText = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** What a vault takes, as the storage figure counts it; only her own vaults have one. */
export const useVaultBytes = () => {
  const storage = useAccountStorage();
  const vaults = storage.data?.vaults ?? {};
  return { storage, bytesOf: (v: Pick<VaultView, "id">): number | undefined => (vaults[v.id] === undefined ? undefined : Number(vaults[v.id])) };
};

/** The copy on this device, read again every second while a vault it keeps is still coming. */
export function useOnDevice(vaults: readonly Pick<VaultView, "id" | "notes">[]): (v: Pick<VaultView, "id" | "notes">) => OnDevice {
  const mirror = useOfflineCopy((s) => s.mirror);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const of = (v: Pick<VaultView, "id" | "notes">) => onDevice(mirror, v);
  const coming = vaults.some((v) => {
    const state = of(v);
    return state.kept && state.here < state.total;
  });
  useEffect(() => {
    if (!coming) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [coming]);
  return of;
}

type Row = DataItem & { vault: VaultView; bytes?: number; device: string };

const newButtonClass = primaryButtonClass.replace("min-h-12 w-full", "min-h-11 flex-none");

/**
 * Your vaults (UX package spec §11.4): one view, two doors, the app's overview of all vaults and Settings › Vaults. A
 * table to compare them by notes and size; a click on a row opens the vault's page, its Open the vault itself. Her
 * favourites first, starred, then her own vaults, then those shared with her, each naming its owner. More vaults… asks for the PIN here too, as in the
 * switcher, always there whether or not she has discreet vaults (discreet spec §3.6).
 */
export default function VaultsList({ level = 2 }: { level?: 1 | 2 }) {
  const vaults = useVaults();
  const { storage, bytesOf } = useVaultBytes();
  const active = useEditor((s) => s.activeVault);
  const openVault = useOpenVault();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [askingPin, setAskingPin] = useState(false);
  const why = useId();
  const offline = useOffline();
  const listed = vaults.data ?? [];
  const deviceOf = useOnDevice(listed);
  // Her favourites first, in the order she added them; then her own, then those shared with her, each kind in the
  // server's order.
  const favourites = useFavourites();
  const starred = favourites.list.flatMap((f) => (f.kind === "vault" ? listed.filter((v) => v.name === f.vault) : []));
  const rest = listed.filter((v) => !starred.includes(v));
  const ordered = [...starred, ...rest.filter((v) => v.owner == null), ...rest.filter((v) => v.owner != null)];
  const largest = Math.max(1, ...ordered.map((v) => bytesOf(v) ?? 0));

  const rows: Row[] = ordered.map((v) => {
    const bytes = bytesOf(v);
    return {
      id: v.name,
      title: v.name,
      vault: v,
      bytes,
      device: onDeviceText(deviceOf(v)),
      searchText: v.owner ?? undefined,
      sortKeys: { notes: v.pending ? -1 : Number(v.notes), size: bytes ?? -1 },
      primaryAction: { label: "Open", onSelect: () => openVault(v.name) },
    };
  });

  const columns: Column<Row>[] = [
    {
      key: "vault",
      label: "Vault",
      render: (r) => {
        const meta = r.vault.pending ? "Being re-encrypted" : r.vault.owner != null ? `from ${ownerLabel(r.vault)}` : null;
        return (
          <span className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-2">
              {starred.includes(r.vault) && (
                <>
                  <Star size={14} strokeWidth={1.8} aria-hidden fill="currentColor" className="flex-none text-accent-text" />
                  <span className="sr-only">Favourite:</span>
                </>
              )}
              <span className="truncate text-text">{r.title}</span>
              {r.title === active && <span className="flex-none rounded-full bg-raised px-2 py-0.5 text-[12px] text-text-body">open now</span>}
            </span>
            {meta && <span className="truncate text-[13px] text-muted">{meta}</span>}
          </span>
        );
      },
    },
    { key: "notes", label: "Notes", sortable: true, render: (r) => <span className="tabular-nums text-text-body">{r.vault.pending ? "" : Number(r.vault.notes).toLocaleString("en-GB")}</span> },
    {
      key: "size",
      label: "Size",
      sortable: true,
      render: (r) =>
        r.bytes === undefined ? null : (
          <span className="flex items-center gap-2 text-text-body">
            {/* Relative to the largest vault; the figure beside it says it in words. */}
            <span aria-hidden className="h-1.5 w-16 flex-none overflow-hidden rounded-full bg-line">
              <span className="block h-full bg-text-body" style={{ width: `${Math.round((r.bytes / largest) * 100)}%` }} />
            </span>
            <span className="whitespace-nowrap">{storageText(r.bytes)}</span>
          </span>
        ),
    },
    { key: "device", label: "On this device", render: (r) => <span className="whitespace-nowrap text-text-body">{r.device}</span> },
    {
      key: "shared",
      label: "Shared",
      render: (r) => <span className="whitespace-nowrap text-text-body">{r.vault.owner == null && Number(r.vault.members ?? 0) > 0 ? peopleText(Number(r.vault.members)) : ""}</span>,
    },
  ];

  const total = storage.data && (
    <span tabIndex={0} title={storageWhy} aria-describedby={why} className="text-[14px] text-muted underline decoration-dotted underline-offset-[3px]">
      {`${storageText(Number(storage.data.used))} used · ${storage.data.limit == null ? "no limit" : `${storageText(Number(storage.data.limit))} limit`}`}
    </span>
  );
  const Heading = level === 1 ? "h1" : "h2";
  const toolbar = (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Heading className={level === 1 ? "text-[28px] leading-tight font-bold text-text" : "text-lg font-bold text-text"}>Your vaults</Heading>
      {total}
      <span id={why} hidden>
        {storageWhy}
      </span>
      <button type="button" onClick={() => setAskingPin(true)} className={`${secondaryButtonClass} ml-auto flex-none`}>
        More vaults…
      </button>
      <button type="button" onClick={() => setCreating(true)} className={newButtonClass}>
        New vault…
      </button>
    </header>
  );

  return (
    <>
      {vaults.isError && <FormError>{errorText(vaults.error)}</FormError>}
      {/* Offline, the bar is the one word on the connection; the total waits for it. */}
      {storage.isError && !offline && <FormError>{errorText(storage.error)}</FormError>}
      <ListView
        title="Your vaults"
        things="vaults"
        items={rows}
        toolbar={toolbar}
        columns={columns}
        empty={vaults.data ? "You have no vault yet." : ""}
        onOpen={(r) => navigate(vaultPageUrl(r.title))}
      />
      {askingPin && <PinDialog onClose={() => setAskingPin(false)} />}
      {creating && (
        <NewVaultDialog
          onClose={() => setCreating(false)}
          onCreated={(name) => {
            setCreating(false);
            openVault(name);
          }}
        />
      )}
    </>
  );
}
