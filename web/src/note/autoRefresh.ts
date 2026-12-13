// SPDX-License-Identifier: AGPL-3.0-or-later
import { sendSetting } from "../settings/account";

const storageKey = "kumbu.autoRefresh";

/**
 * "Refresh Read mode automatically": whether Read mode takes a version written elsewhere by itself. Off unless
 * chosen; the person's on every device (settings/account.ts), with its copy in this browser. Storage may be blocked,
 * so every access is guarded.
 */
export function storedAutoRefresh(): boolean {
  try {
    return localStorage.getItem(storageKey) === "on";
  } catch {
    return false;
  }
}

export function setAutoRefresh(on: boolean): void {
  keepAutoRefresh(on);
  sendSetting({ autoRefresh: on });
}

/** Keeps the choice as this browser's copy, without sending it: the account's. */
export function keepAutoRefresh(on: boolean): void {
  try {
    if (on) localStorage.setItem(storageKey, "on");
    else localStorage.removeItem(storageKey);
  } catch {
    // Not kept: Read mode goes on asking with its bar.
  }
}
