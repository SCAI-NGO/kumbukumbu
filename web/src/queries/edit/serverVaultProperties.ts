// SPDX-License-Identifier: AGPL-3.0-or-later
// The vault's properties from the server (GET /api/vaults/{vault}/properties), by hand until the generated schema has
// them; a type changes through PUT …/properties/{name}/type, semantic text through the vault's list (PUT
// …/properties/semantic, the owner's alone).
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, call, HttpError } from "../../api/client";
import { atLeast, useLevel } from "../../api/notes";
import type { VaultPropertiesPort, VaultProperty } from "./vaultProperties";

type Answer<T> = Promise<{ data?: T; error?: unknown; response: Response }>;
type Init = { params: { path: Record<string, string> }; body?: unknown };
const untyped = api as unknown as { GET<T>(url: string, init: Init): Answer<T>; PUT<T>(url: string, init: Init): Answer<T> };

type Semantic = { name: string; embedded: number; total: number };

/** A property's type is the vault's, read by every member's queries: it takes `maintain` to change, as the server says. */
export const TYPE_REFUSAL = "Only those who may maintain this vault change its property types: every query here reads its properties by them.";
export const OWNER_ONLY = "Only the vault's owner chooses which properties are searched by meaning.";

const semanticList = (vault: string) => call(untyped.GET<Semantic[]>("/api/vaults/{vault}/properties/semantic", { params: { path: { vault } } }));

async function putSemantic(vault: string, properties: string[]) {
  try {
    await call(untyped.PUT<void>("/api/vaults/{vault}/properties/semantic", { params: { path: { vault } }, body: { properties } }));
  } catch (e) {
    // A member is answered as if the list weren't there, as on the owner's other endpoints.
    if (e instanceof HttpError && e.status === 404) throw new Error(OWNER_ONLY);
    throw e;
  }
}

const putType = (vault: string, name: string, type: string) =>
  call(untyped.PUT<void>("/api/vaults/{vault}/properties/{name}/type", { params: { path: { vault, name } }, body: { type } }));

/** The port the app runs with: reading is for every reader of the vault, changing a type for those who may maintain it. */
export function serverVaultProperties(queryClient: QueryClient): VaultPropertiesPort {
  return {
    use(vault) {
      const answer = useQuery({
        queryKey: ["vault-properties", vault],
        queryFn: () => call(untyped.GET<VaultProperty[]>("/api/vaults/{vault}/properties", { params: { path: { vault } } })),
        enabled: vault !== "",
        staleTime: 60_000,
      });
      const level = useLevel(vault);
      const properties = useMemo(() => (answer.data ? new Map(answer.data.map((p) => [p.name, p])) : null), [answer.data]);
      return { properties, refusal: atLeast(level, "maintain") ? null : TYPE_REFUSAL };
    },
    async setType(vault, name, type) {
      const listed = (await semanticList(vault)).map((s) => s.name);
      const isListed = listed.some((n) => n.toLowerCase() === name.toLowerCase());
      try {
        if (type === "semantic") {
          // The list first, the owner's alone: a refusal leaves the type as it was. Obsidian reads it as text.
          if (!isListed) await putSemantic(vault, [...listed, name]);
          await putType(vault, name, "text");
        } else {
          if (isListed) await putSemantic(vault, listed.filter((n) => n.toLowerCase() !== name.toLowerCase()));
          await putType(vault, name, type);
        }
      } finally {
        await queryClient.invalidateQueries({ queryKey: ["vault-properties", vault] });
      }
    },
  };
}
