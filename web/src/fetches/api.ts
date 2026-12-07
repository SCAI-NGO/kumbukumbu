// SPDX-License-Identifier: AGPL-3.0-or-later
import { useInfiniteQuery } from "@tanstack/react-query";
import { api, call } from "../api/client";
import type { components } from "../api/schema";

export type FetchLogView = components["schemas"]["FetchLogView"];
export type FetchSummary = components["schemas"]["FetchSummaryView"];
export type FetchEntry = components["schemas"]["FetchEntryView"];

/** The periods the server shows the log over. */
export const periods = [1, 7, 90] as const;
export type Period = (typeof periods)[number];

/** The period shown at first, left out of the address. */
export const defaultPeriod: Period = 7;

/** The period an address's `?days=` names: one the server shows, or the default. */
export const periodOf = (days: string | null): Period => periods.find((p) => String(p) === days) ?? defaultPeriod;

/**
 * A vault's fetch log over `days` (named sources and curl design §6.3), or with no vault the person's own fetches of every
 * vault and none ("Fetch log, all vaults"): what the server lets the person see of it, 200 entries a page; each further page
 * goes on before the last one (`next`).
 */
export const useFetchLog = (vault: string | null, days: Period) =>
  useInfiniteQuery({
    queryKey: ["fetches", vault, days],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam: before }) =>
      call(
        vault === null
          ? api.GET("/api/account/fetches", {
              params: { query: { days, before } },
            })
          : api.GET("/api/vaults/{vault}/fetches", {
              params: { path: { vault }, query: { days, before } },
            }),
      ),
    getNextPageParam: (page) => page.next ?? undefined,
    retry: false,
  });
