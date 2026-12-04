// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { api, call } from "../api/client";

// The activity chart's JSON, as `WriteActivityApi` answers it. Kept here until the generated schema has it.

/** One day (`yyyy-MM-dd`, in the zone asked for): her own writes by hand, other people's, and agents'. */
export type ActivityDay = { day: string; you: number; others: number; agents: number };
/** A vault's days, oldest first, under her name for it. */
export type ActivityVault = { name: string; days: ActivityDay[] };
/** The days kept (`KUMBU_ACTIVITY_DAYS`) and each vault the session shows. */
export type ActivityView = { days: number; vaults: ActivityVault[] };

type Init = { params: { query: Record<string, string> } };
const untyped = api as unknown as { GET<T>(url: string, init: Init): Promise<{ data?: T; error?: unknown; response: Response }> };

/** The browser's time zone, whose days the counts fall on. */
export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The write counts of every vault the session shows, or of `vault` alone (activity chart design §4). */
export function useWriteActivity(vault?: string) {
  const query: Record<string, string> = { zone: browserZone() };
  if (vault !== undefined) query.vault = vault;
  return useQuery({
    queryKey: ["write-activity", vault ?? null, query.zone],
    queryFn: () => call(untyped.GET<ActivityView>("/api/write-activity", { params: { query } })),
    retry: false,
  });
}

/** The vaults' days added up, day by day; they share the server's days, so they line up. */
export function sumDays(vaults: ActivityVault[]): ActivityDay[] {
  const first = vaults[0]?.days ?? [];
  return first.map((d, i) =>
    vaults.reduce<ActivityDay>(
      (sum, v) => {
        const day = v.days[i];
        return day ? { day: sum.day, you: sum.you + day.you, others: sum.others + day.others, agents: sum.agents + day.agents } : sum;
      },
      { day: d.day, you: 0, others: 0, agents: 0 },
    ),
  );
}
