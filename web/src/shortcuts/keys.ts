// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether `e` is the key a shortcut writes as `key`, whose place on a US keyboard is `code`. A key that types a Latin
 * letter is taken by that letter, so that the shortcut follows the layout: Ctrl+Z on a German keyboard, where Z sits at
 * Y's place, or Ctrl+A on AZERTY. Any other key by its place, or by what it types: the digits, which AZERTY types with
 * Shift; the letters of a Cyrillic or Greek layout; a letter that ⌥ turns into another character on a Mac.
 */
export const isKey = (e: Pick<KeyboardEvent, "key" | "code">, key: string, code: string) =>
  /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === key.toLowerCase() : e.code === code || e.key === key;
