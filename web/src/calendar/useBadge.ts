// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { useSession } from "../state/session";
import { vaultsQuery } from "../api/notes";
import { badgeQuery } from "./api";
import { watchesQuery, type WatchesView } from "../watch/api";

/** A count of What's on and whether anything in it is overdue: all of it, or one vault's share. */
export type Share = { count: number; overdue: boolean };
export type BadgeCount = Share & { vaults: Map<string, Share> };

/** The installed app's icon carries the count where the browser has the Badging API; elsewhere nothing happens. */
export function setAppBadge(count: number) {
  if (!("setAppBadge" in navigator)) return;
  navigator.setAppBadge(count).catch(() => {});
}

export function clearAppBadge() {
  if (!("clearAppBadge" in navigator)) return;
  navigator.clearAppBadge().catch(() => {});
}

// A sign-out, a session that ended and another user's session take the count off the icon: it was the last one's.
useSession.subscribe((session, previous) => {
  if (previous.user !== null && session.user?.id !== previous.user.id) clearAppBadge();
});

const none: Share = { count: 0, overdue: false };

type Counted = { count: number; overdue: boolean; vaults: { vault: string; count: number; overdue: boolean }[] };

/** What's on's count with the watches' unseen changes added, in all and per vault. */
function withWatched(entries: Counted, watched: WatchesView | undefined): Counted {
  if (!watched || watched.count === 0) return entries;
  const vaults = new Map(entries.vaults.map((v) => [v.vault, { ...v }]));
  for (const w of watched.watches) {
    if (w.count === 0) continue;
    const share = vaults.get(w.vault) ?? { vault: w.vault, count: 0, overdue: false };
    share.count += w.count;
    vaults.set(w.vault, share);
  }
  return { count: entries.count + watched.count, overdue: entries.overdue, vaults: [...vaults.values()] };
}

/** The names of the discreet vaults in the list, one per line: a value an effect can depend on. */
const discreetNames = (vaults: { name: string; discreet?: boolean }[]) =>
  vaults
    .filter((v) => v.discreet)
    .map((v) => v.name)
    .join("\n");

/**
 * The badge (spec §7.7): the length of What's on over the vaults the session shows, the share of each, and whether
 * anything is overdue. Asked when the app opens, again whenever it comes back to the foreground (TanStack's
 * `visibilitychange`) and after a change to an entry (`["whats-on"]` is invalidated). The app's icon follows it without
 * the shares of discreet vaults, shown or not (§7.7, amended 2026-11-14): it outlives the session. Until the vault list
 * is in, which says which vaults are discreet, the icon is left as it is; so it is while the list is being asked again:
 * showing the discreet vaults asks for both at once, and a count that comes first would otherwise be taken apart with the
 * list from before, which left them out. The changes of watched notes and folders count in (ADR 0139), each in its vault's
 * share; they are never overdue.
 */
export function useBadge(): BadgeCount {
  const { data: entries } = useQuery({ ...badgeQuery, staleTime: 30_000, refetchOnWindowFocus: "always" });
  const { data: watched } = useQuery({ ...watchesQuery, staleTime: 30_000, refetchOnWindowFocus: "always" });
  const data = useMemo(() => entries && withWatched(entries, watched), [entries, watched]);
  const { data: discreet, isFetching: listing } = useQuery({ ...vaultsQuery, select: discreetNames });
  const icon = useMemo(() => {
    if (!data || discreet === undefined || listing) return undefined;
    const names = new Set(discreet ? discreet.split("\n") : []);
    return data.vaults.reduce((left, v) => (names.has(v.vault) ? left - v.count : left), data.count);
  }, [data, discreet, listing]);
  useEffect(() => {
    if (icon === undefined) return;
    if (icon > 0) setAppBadge(icon);
    else clearAppBadge();
  }, [icon]);
  return useMemo(
    () =>
      data
        ? { count: data.count, overdue: data.overdue, vaults: new Map(data.vaults.map((v) => [v.vault, { count: v.count, overdue: v.overdue }])) }
        : { ...none, vaults: new Map() },
    [data],
  );
}
