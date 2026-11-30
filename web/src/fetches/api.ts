// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { api, call } from "../api/client";
import type { components } from "../api/schema";

export type FetchLogView = components["schemas"]["FetchLogView"];
export type FetchSummary = components["schemas"]["FetchSummaryView"];
export type FetchEntry = components["schemas"]["FetchEntryView"];

/** The periods the server shows the log over. */
export const periods = [1, 7, 90] as const;
export type Period = (typeof periods)[number];

/** A vault's fetch log over `days` (named sources and curl design §6.3): what the server lets the person see of it. */
export const useFetchLog = (vault: string, days: Period) =>
  useQuery({
    queryKey: ["fetches", vault, days],
    queryFn: () => call(api.GET("/api/vaults/{vault}/fetches", { params: { path: { vault }, query: { days } } })),
    retry: false,
  });
