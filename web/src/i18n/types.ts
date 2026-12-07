// SPDX-License-Identifier: AGPL-3.0-or-later
import type en from "./locales/en";

/**
 * A translation: every key of English, each a string. A language may add plural forms English lacks (French's `_many`,
 * Ukrainian's `_few`); i18n.test.ts checks that every language says every key, in each plural form its language needs.
 */
export type Messages<T = typeof en> = { [K in keyof T]: T[K] extends string ? string : Messages<T[K]> } & { [plural: `${string}_${"zero" | "two" | "few" | "many"}`]: string };
