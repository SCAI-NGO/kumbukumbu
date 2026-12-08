// SPDX-License-Identifier: AGPL-3.0-or-later
// The parts of pyodide.mjs that vite.config.ts uses.
/** `package`: the lazy package (scipy) a wheel belongs to; none for the files Python loads with. */
export type Listed = { name: string; sha256: string; package?: string };
export function listing(source: string, lock: unknown): Listed[];
export function pyodidePackage(web: string): { source: string; version: string; lock: unknown };
export function stack(lock: unknown, version: string): [string, string][];
