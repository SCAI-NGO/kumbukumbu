// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { userKey } from "eidolon-core/store/mirror";
import { useEffect } from "react";
import { api, call } from "../api/client";
import { vaultsQuery } from "../api/notes";
import { background } from "../api/use";
import { useSeen } from "../callouts/choice";
import { adoptSkinTone, isSkinTone, skinTone } from "../emoji/recent";
import { adoptLanguage, isLanguage, storedLanguage } from "../i18n/i18n";
import { keepAutoRefresh, storedAutoRefresh } from "../note/autoRefresh";
import { isDelimiter, keepCsvDelimiter, readCsvDelimiter } from "../note/blocks/csv";
import { adoptTreeOrder, deviceTreeOrders } from "../shell/treeOrder";
import { useSession } from "../state/session";
import { keepVoice, storedVoice } from "../voice/api";
import { claimSync, forgetAccountSync, namesOf, pendingFor, pendingSettings, sendSetting, sendSettingsWith, unmarkPending, type AccountSettings, type Scalar, type SettingsChange } from "./account";

/**
 * Each setting as this device keeps it: its copy, the value it has when never chosen, and how the account's is adopted
 * (checked again here: never trusted, the server's answer included).
 */
const scalars: Record<Scalar, { device(): string | boolean | null; fallback: string | boolean | null; adopt(value: string | boolean): void }> = {
  language: { device: storedLanguage, fallback: "system", adopt: (v) => void ((v === "system" || isLanguage(v)) && adoptLanguage(v)) },
  voice: { device: storedVoice, fallback: null, adopt: (v) => typeof v === "string" && keepVoice(v) },
  skinTone: { device: skinTone, fallback: "none", adopt: (v) => isSkinTone(v) && adoptSkinTone(v) },
  csvDelimiter: { device: readCsvDelimiter, fallback: ";", adopt: (v) => isDelimiter(v) && keepCsvDelimiter(v) },
  autoRefresh: { device: storedAutoRefresh, fallback: false, adopt: (v) => typeof v === "boolean" && keepAutoRefresh(v) },
};

/**
 * Brings the device's copy and the account together (design §5) and answers what to send: a change pending here wins
 * and is sent; else what the account holds wins and becomes the copy; what it never had, while the device has a choice,
 * is sent (the first device wins). The discoveries seen are merged both ways.
 */
function reconcile(account: AccountSettings): SettingsChange {
  const pending = new Set(pendingSettings());
  const change: Record<string, unknown> = {};
  for (const [name, setting] of Object.entries(scalars) as [Scalar, (typeof scalars)[Scalar]][]) {
    const device = setting.device();
    const held = account[name];
    if (pending.has(name) || (held === null && device !== setting.fallback)) change[name] = device;
    else if (held !== null && held !== device) setting.adopt(held);
  }

  const kept = deviceTreeOrders();
  const treeOrders: Record<string, string> = {};
  for (const [vault, order] of Object.entries(account.treeOrders)) if (!(pending.has(`treeOrders.${vault}`) && vault in kept)) adoptTreeOrder(vault, order);
  for (const [vault, order] of Object.entries(kept)) if (pending.has(`treeOrders.${vault}`) || !(vault in account.treeOrders)) treeOrders[vault] = order;
  if (Object.keys(treeOrders).length) change.treeOrders = treeOrders;

  const seen = useSeen.getState().seen;
  const onAccount = new Set(account.discoveriesSeen);
  const unsent = [...seen].filter((k) => !onAccount.has(k));
  useSeen.getState().adopt(account.discoveriesSeen);
  if (unsent.length) change.discoveriesSeen = unsent;

  // Pending with nothing left to send: a discreet vault's order, gone with its page.
  const sent = namesOf(change as SettingsChange);
  unmarkPending([...pending].filter((n) => !sent.includes(n)));
  return change as SettingsChange;
}

const patch = (change: SettingsChange, own: boolean) =>
  call(api.PATCH("/api/account/settings", { body: change, headers: own ? background : {} }));

/**
 * Reads the account's settings, adopts them and sends what it lacks; from then on a change is sent as it is made.
 * Offline, or refused, the device's copy holds and what is pending stays so, for the next start.
 */
export async function syncAccount(queryClient: QueryClient, userId: string): Promise<void> {
  // Someone else signed in meanwhile: theirs is read on its own.
  const still = () => useSession.getState().user?.id === userId;
  const hash = await userKey(userId);
  if (!still()) return;
  pendingFor(hash);
  let account: AccountSettings;
  try {
    account = await call(api.GET("/api/account/settings", { headers: background }));
  } catch {
    return;
  }
  // Tree orders name vaults: adopted once the list says which are discreet, whose orders the device mustn't keep.
  await queryClient.ensureQueryData(vaultsQuery).catch(() => {});
  if (!still()) return;
  const change = reconcile(account);
  sendSettingsWith(patch);
  // The app's own write: one that fails is tried again at the next start, by the same rules.
  if (Object.keys(change).length) sendSetting(change, true);
}

// Someone else, or no one: nothing more is sent to the account until the next one's is read.
useSession.subscribe((s, before) => {
  if (s.user?.id !== before.user?.id) forgetAccountSync();
});

/** Mounted where the session is: once signed in, the account's settings are read and kept in step. */
export function useAccountSettings() {
  const userId = useSession((s) => s.user?.id ?? null);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (userId && claimSync(userId)) void syncAccount(queryClient, userId);
  }, [userId, queryClient]);
}
