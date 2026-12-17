// SPDX-License-Identifier: AGPL-3.0-or-later
// The notes a share can land in (ADR 0169), and those used last, kept per vault on this device.
import { keepsChoices } from "../state/deviceChoices";
import { useSession } from "../state/session";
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

/** A discreet vault's recent targets, kept for the page only (discreet spec §3.5), and for the user signed in. */
const inPage = new Map<string, string[]>();
useSession.subscribe((s, before) => {
  if (before.user !== null && s.user?.id !== before.user.id) inPage.clear();
});

/** The notes of `vault` shares went to last, the most recent first. */
export function recentTargets(vault: string): string[] {
  return (inPage.get(vault) ?? stored()[vault] ?? []).slice(0, RECENT);
}

/** Puts `path` first among `vault`'s recent targets. The Inbox isn't one: it is always offered. */
export function rememberTarget(vault: string, path: string): void {
  if (!keepsChoices(vault)) {
    inPage.set(vault, [path, ...recentTargets(vault).filter((p) => p !== path)].slice(0, RECENT));
    return;
  }
  const all = stored();
  all[vault] = [path, ...(all[vault] ?? []).filter((p) => p !== path)].slice(0, RECENT);
  try {
    localStorage.setItem(CAPTURE_TARGETS, JSON.stringify(all));
  } catch {
    // Storage is blocked: nothing is remembered.
  }
}

/** The names Windows keeps for devices, compared on the part before the first dot. */
const RESERVED = new Set(["CON", "PRN", "AUX", "NUL", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`COM${n}`, `LPT${n}`])]);

/** The longest name a file system stores, in UTF-8 bytes (`NoteNames.MaxNameBytes`). */
const MAX_NAME_BYTES = 255;

/**
 * The file name a new note typed as `typed` gets (NFC, with `.md`), or null where the server would refuse it
 * (`NoteNames.NameProblem`): empty, a leading dot, a control or unseen character, one Windows can't store, a trailing
 * dot or space, a name Windows reserves, or too long. Refused here, it is never refused after the files went up.
 */
export function newNoteName(typed: string): string | null {
  const name = typed.normalize("NFC").trim();
  const file = /\.md$/i.test(name) ? name : `${name}.md`;
  if (!name || file.startsWith(".") || /[/<>:"\\|?*]/.test(file) || /[. ]$/.test(file)) return null;
  // Controls (C0, DEL, C1), line and paragraph separators, and format characters but the joiners and the tag characters.
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(file) || [...file].some((c) => /\p{Cf}/u.test(c) && !/[\u200c\u200d\u{e0020}-\u{e007f}]/u.test(c))) return null;
  if (RESERVED.has(file.split(".")[0].toUpperCase())) return null;
  return new TextEncoder().encode(file).length <= MAX_NAME_BYTES ? file : null;
}
