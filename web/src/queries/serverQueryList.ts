// SPDX-License-Identifier: AGPL-3.0-or-later
// A vault's queries from the server (GET /api/vaults/{vault}/queries), by hand until the generated schema has it.
import { useQueries } from "@tanstack/react-query";
import { api, call } from "../api/client";
import type { ListedQuery, QueryListPort } from "./queryList";

type Answer<T> = Promise<{ data?: T; error?: unknown; response: Response }>;
type Init = { params: { path: Record<string, string> } };
const untyped = api as unknown as { GET<T>(url: string, init: Init): Answer<T> };

export const serverQueryList: QueryListPort = {
  use(vaults) {
    return useQueries({
      queries: vaults.map((vault) => ({
        queryKey: ["vault-queries", vault],
        queryFn: () => call(untyped.GET<ListedQuery[]>("/api/vaults/{vault}/queries", { params: { path: { vault } } })),
        staleTime: 60_000,
      })),
      combine: (answers) =>
        answers.every((a) => a.data === undefined) ? null : vaults.flatMap((vault, i) => (answers[i].data ?? []).map((q) => ({ ...q, path: `/${vault}/${q.path}` }))),
    });
  },
};
