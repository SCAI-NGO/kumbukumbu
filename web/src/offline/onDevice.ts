// SPDX-License-Identifier: AGPL-3.0-or-later
import { attachmentKind, isMarker } from "eidolon-core/engine/paths";
import { mirrors, type OfflineChoice } from "eidolon-core/store/choice";
import type { SealedMirror } from "eidolon-core/store/mirror";
import { formatLocale, i18n } from "../i18n/i18n";

/** How much of a vault this device keeps: its notes here of all of them, or none while it isn't kept. */
export type OnDevice = { kept: false } | { kept: true; here: number; total: number };

/**
 * A vault's place in the copy on this device (UX package spec §11.4, the Vaults list and the vault page): kept or not,
 * and while its notes come, how many are here. Without an open copy, it is online only. A vault chosen but not held yet
 * has none of the list's `notes` here.
 */
export function onDevice(mirror: SealedMirror | null, vault: { id: string; notes: number | string }): OnDevice {
  if (mirror === null || mirror.locked || !mirrors(mirror.choice, vault.id)) return { kept: false };
  const held = mirror.vault(vault.id);
  if (held === undefined) return { kept: true, here: 0, total: Number(vault.notes) };
  const notes = held.list().filter((e) => e.remote !== undefined && attachmentKind(e.path) === null && !isMarker(e.path));
  return { kept: true, here: notes.filter((e) => e.local !== undefined).length, total: notes.length };
}

/**
 * The choice with `id` kept here or not (the vault page's On this device): with Keep new vaults on, it is left out by
 * name, else chosen by name, so no other vault changes and the switch stays as it is.
 */
export function keepVault(c: OfflineChoice, id: string, keep: boolean): OfflineChoice {
  if (c.all) {
    const except = (c.except ?? []).filter((v) => v !== id);
    return { ...c, except: keep ? except : [...except, id] };
  }
  return { ...c, vaults: keep ? [...new Set([...c.vaults, id])] : c.vaults.filter((v) => v !== id) };
}

/**
 * Keep new vaults on this device, or not (UX package spec §11.5): only the vaults to come change. The vaults there are,
 * `listed`, keep their place either way: named as left out once it is on, named as kept once it is off.
 */
export function keepNewVaults(c: OfflineChoice, listed: readonly string[], on: boolean): OfflineChoice {
  if (on === c.all) return c;
  const kept = listed.filter((id) => mirrors(c, id));
  return on ? { ...c, all: true, vaults: [], except: listed.filter((id) => !kept.includes(id)) } : { ...c, all: false, vaults: kept, except: [] };
}

/** "All", "2 of 3" or "Online only"; called while a component renders. */
export const onDeviceText = (state: OnDevice) =>
  !state.kept
    ? i18n.t("offline.onDevice.online")
    : state.here >= state.total
      ? i18n.t("offline.onDevice.all")
      : i18n.t("offline.onDevice.some", { here: state.here.toLocaleString(formatLocale()), total: state.total.toLocaleString(formatLocale()) });
