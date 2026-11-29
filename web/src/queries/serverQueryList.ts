// SPDX-License-Identifier: AGPL-3.0-or-later
// A vault's queries from the server (GET /api/vaults/{vault}/queries), by hand until the generated schema has it.
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, call } from "../api/client";
import type { ListedQuery, QueryListPort } from "./queryList";

type Answer<T> = Promise<{ data?: T; error?: unknown; response: Response }>;
type Init = { params: { path: Record<string, string> } };
const untyped = api as unknown as { GET<T>(url: string, init: Init): Answer<T> };

export const serverQueryList: QueryListPort = {
  use(vault) {
    const answer = useQuery({
      queryKey: ["vault-queries", vault],
      queryFn: () => call(untyped.GET<ListedQuery[]>("/api/vaults/{vault}/queries", { params: { path: { vault } } })),
      enabled: vault !== "",
      staleTime: 60_000,
    });
    return useMemo(() => answer.data?.map((q) => ({ ...q, path: `/${vault}/${q.path}` })) ?? null, [answer.data, vault]);
  },
};
