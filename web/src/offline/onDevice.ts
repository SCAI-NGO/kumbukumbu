// SPDX-License-Identifier: AGPL-3.0-or-later
import { attachmentKind, isMarker } from "eidolon-core/engine/paths";
import { mirrors, type OfflineChoice } from "eidolon-core/store/choice";
import type { SealedMirror } from "eidolon-core/store/mirror";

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
 * The choice with `id` kept here or not (Settings › This device and the vault page alike): All my vaults goes off, and
 * the vaults it kept, `listed`, stay chosen one by one, so nothing else goes.
 */
export function keepVault(c: OfflineChoice, listed: string[], id: string, keep: boolean): OfflineChoice {
  const ids = c.all ? listed : c.vaults;
  return { ...c, all: false, vaults: keep ? [...new Set([...ids, id])] : ids.filter((v) => v !== id) };
}

/** "All", "2 of 3" or "Online only". */
export const onDeviceText = (state: OnDevice) =>
  !state.kept ? "Online only" : state.here >= state.total ? "All" : `${state.here.toLocaleString("en-GB")} of ${state.total.toLocaleString("en-GB")}`;
