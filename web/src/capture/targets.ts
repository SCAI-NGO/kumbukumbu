// SPDX-License-Identifier: AGPL-3.0-or-later
// The notes a share can land in (ADR 0169), and those used last, kept per vault on this device.
import { CAPTURE_TARGETS } from "./shares";

/** Where a share's entry goes: the vault's Inbox.md, a note there, or a note made for it (`path` in the vault, with `.md`). */
export type Target = { kind: "inbox" } | { kind: "note"; path: string } | { kind: "new"; path: string };

/** How many recent targets a vault keeps. */
const RECENT = 5;

/** Every vault's recent targets as stored; anything else stored under the key, or storage blocked, counts as none. */
function stored(): Record<string, string[]> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(CAPTURE_TARGETS) ?? "{}");
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter((e): e is [string, string[]] => Array.isArray(e[1]) && e[1].every((p) => typeof p === "string")),
    );
  } catch {
    return {};
  }
}

/** The notes of `vault` shares went to last, the most recent first. */
export function recentTargets(vault: string): string[] {
  return (stored()[vault] ?? []).slice(0, RECENT);
}

/** Puts `path` first among `vault`'s recent targets. The Inbox isn't one: it is always offered. */
export function rememberTarget(vault: string, path: string): void {
  const all = stored();
  all[vault] = [path, ...(all[vault] ?? []).filter((p) => p !== path)].slice(0, RECENT);
  try {
    localStorage.setItem(CAPTURE_TARGETS, JSON.stringify(all));
  } catch {
    // Storage is blocked: nothing is remembered.
  }
}
