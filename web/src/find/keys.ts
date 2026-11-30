// SPDX-License-Identifier: AGPL-3.0-or-later
import { isMac } from "../palette/usePaletteShortcut";

type Keys = Pick<KeyboardEvent, "key" | "code" | "altKey" | "shiftKey" | "metaKey" | "ctrlKey">;

/** The letter `letter` by its character, or by its place where the key types no Latin letter (Cyrillic, Greek, or ƒ under Option). */
const isLetter = (e: Keys, letter: string, byPlace = false) =>
  !byPlace && /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === letter : e.code === `Key${letter.toUpperCase()}`;

/** Ctrl (Cmd on a Mac) held alone, besides `alt` and `shift` as given. */
const mod = (e: Keys, alt = false, shift = false) =>
  e.altKey === alt && e.shiftKey === shift && (isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);

/** Find in the note: Ctrl+F, Cmd+F on a Mac. */
export const isFindKey = (e: Keys) => isLetter(e, "f") && mod(e);

/** Find and replace in the note: Ctrl+H; Option+Cmd+F on a Mac, where Cmd+H hides the app. */
export const isReplaceKey = (e: Keys) => (isMac() ? isLetter(e, "f", true) && mod(e, true) : isLetter(e, "h") && mod(e));

/** Find and replace across a vault: Ctrl+Shift+F, Cmd+Shift+F on a Mac. */
export const isFindVaultKey = (e: Keys) => isLetter(e, "f") && mod(e, false, true);
