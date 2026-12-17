// SPDX-License-Identifier: AGPL-3.0-or-later
import { vaultOf } from "../api/paths";
import { forgetCaptures, forgetCaptureVaults } from "../capture/shares";
import { useDiscreet } from "../discreet/state";
import { useSession } from "./session";

/**
 * Choices this browser keeps per vault in local storage (S8-18): a query view's sort, collapsed groups and table or
 * chart (`kumbu.query.<kind>:/<vault>/<path>#<view>`), an embedded image shown in a note
 * (`kumbu.query.image:/<vault>/<note>#/<vault>/<image>`), a note's folded sections (`kumbu.query.fold:/<vault>/<note>`) and the tree's order (`kumbu.treeOrder.<vault>`);
 * the share target's vault and recent notes (capture/shares.ts) follow the same rule. Their keys
 * name the vault and its notes, and collapsed groups hold property values, so nothing of a discreet vault is kept
 * (discreet spec §3.5): its choices last as long as the page. A vault's go once it is known to be discreet or is
 * hidden again, and every one at the session's end, so the next person at the browser finds none.
 */
const QUERY = "kumbu.query.";
const TREE = "kumbu.treeOrder";

/** The vault a stored key belongs to; "" for the tree's order of the whole device, which names none. */
function vaultOfKey(key: string): string | null {
  if (key.startsWith(QUERY)) return vaultOf(key.slice(key.indexOf(":") + 1)) ?? null;
  if (key === TREE) return "";
  if (key.startsWith(`${TREE}.`)) return key.slice(TREE.length + 1);
  return null;
}

/** Whether `vault`'s choices may go into storage: not while it is, or was, listed as discreet in this tab. */
export function keepsChoices(vault: string | null | undefined): boolean {
  if (!vault) return true;
  const { names, listed, gone } = useDiscreet.getState();
  return !names.has(vault) && !listed.has(vault) && !gone.has(vault);
}

/** Removes the stored choices of `vaults`, or every one. Storage may be blocked: then there are none. */
export function forgetChoices(vaults?: ReadonlySet<string>): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) {
      const vault = key === null ? null : vaultOfKey(key);
      if (vault !== null && (vaults === undefined || vaults.has(vault))) localStorage.removeItem(key!);
    }
  } catch {
    // Nothing is stored.
  }
}

useDiscreet.subscribe((s, before) => {
  if (s.names === before.names && s.listed === before.listed && s.gone === before.gone) return;
  const discreet = new Set([...s.names, ...s.listed, ...s.gone]);
  if (discreet.size === 0) return;
  forgetChoices(discreet);
  forgetCaptureVaults(discreet);
});
useSession.subscribe((s, before) => {
  if (before.user !== null && s.user?.id !== before.user.id) forgetChoices();
  // By name: an offline sign-in knows no id, and the same user's session view, once online, keeps what waits.
  if (before.user !== null && s.user?.username.toLowerCase() !== before.user.username.toLowerCase()) forgetCaptures();
});
