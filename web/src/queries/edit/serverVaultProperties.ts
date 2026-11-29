// SPDX-License-Identifier: AGPL-3.0-or-later
// The vault's properties from the server (GET /api/vaults/{vault}/properties), by hand until the generated schema has it.
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, call } from "../../api/client";
import type { VaultPropertiesPort, VaultProperty } from "./vaultProperties";

type Answer<T> = Promise<{ data?: T; error?: unknown; response: Response }>;
type Init = { params: { path: Record<string, string> } };
const untyped = api as unknown as { GET<T>(url: string, init: Init): Answer<T> };

/**
 * The port the app runs with. Reading is for every reader of the vault; changing a type waits for the server's
 * PUT (plan B6), so until then the menu shows the types without offering a change.
 */
export const serverVaultProperties: VaultPropertiesPort = {
  use(vault) {
    const answer = useQuery({
      queryKey: ["vault-properties", vault],
      queryFn: () => call(untyped.GET<VaultProperty[]>("/api/vaults/{vault}/properties", { params: { path: { vault } } })),
      enabled: vault !== "",
      staleTime: 60_000,
    });
    const properties = useMemo(() => (answer.data ? new Map(answer.data.map((p) => [p.name, p])) : null), [answer.data]);
    return { properties, refusal: "Types are read from the vault's .obsidian/types.json; changing one here comes in a later step." };
  },
  setType: () => Promise.reject(new Error("Changing a property's type isn't available yet.")),
};
