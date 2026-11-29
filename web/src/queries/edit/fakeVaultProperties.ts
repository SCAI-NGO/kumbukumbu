// SPDX-License-Identifier: AGPL-3.0-or-later
// A vault's properties held in memory, for tests and until the server's endpoint lands (plan, Track D, D4).
import { useSyncExternalStore } from "react";
import type { UiType, VaultPropertiesPort, VaultProperty } from "./vaultProperties";

export const property = (over: Partial<VaultProperty> & { name: string }): VaultProperty => ({
  declared: null,
  semantic: null,
  notes: 31,
  kinds: {},
  misfits: {},
  guess: null,
  ...over,
});

/** A port over properties by vault; `setType` changes them as the server would and records each call. */
export function fakeVaultProperties(byVault: Record<string, VaultProperty[]>, { refusal = null as string | null, fail = false } = {}) {
  let state = Object.fromEntries(Object.entries(byVault).map(([v, ps]) => [v, new Map(ps.map((p) => [p.name, p]))]));
  const listeners = new Set<() => void>();
  const calls: Array<{ vault: string; name: string; type: UiType }> = [];
  const port: VaultPropertiesPort = {
    use(vault) {
      const properties = useSyncExternalStore(
        (l) => (listeners.add(l), () => listeners.delete(l)),
        () => state[vault] ?? null,
      );
      return { properties, refusal };
    },
    async setType(vault, name, type) {
      calls.push({ vault, name, type });
      if (fail) throw new Error("The server didn't answer.");
      const map = new Map(state[vault]);
      const p = map.get(name)!;
      map.set(name, { ...p, declared: type === "semantic" ? "text" : type, semantic: type === "semantic" ? { embedded: 0, total: p.notes } : null });
      state = { ...state, [vault]: map };
      listeners.forEach((l) => l());
    },
  };
  return { port, calls };
}
