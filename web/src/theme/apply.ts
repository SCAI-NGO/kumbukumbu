// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useSyncExternalStore } from "react";
import { defaultSchemeFor, schemes } from "./schemes";

const storageKey = "kumbu.theme";
// Until 0.9.0: one scheme's name, or nothing for following the system. Read once more and replaced at the start.
const oldKey = "kumbu.scheme";

export type Mode = "system" | "dark" | "light";

/** When which theme applies: the night's is a dark scheme, the day's a light one; Dark and Light use them too. */
export interface Theme {
  mode: Mode;
  night: string;
  day: string;
}

const modes: readonly Mode[] = ["system", "dark", "light"];
const following: Theme = { mode: "system", night: defaultSchemeFor(true), day: defaultSchemeFor(false) };
const fits = (id: unknown, light: boolean): id is string => schemes.some((s) => s.id === id && s.light === light);

// Told of every choice, wherever it is made: the palette's and the Appearance window's.
const listeners = new Set<() => void>();

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parse(kept: string): Partial<Record<keyof Theme, unknown>> | null {
  try {
    return JSON.parse(kept) as Partial<Record<keyof Theme, unknown>> | null;
  } catch {
    // Not ours: as if nothing were chosen.
    return null;
  }
}

/** The user's choice, or following the system; storage may be blocked or hold anything, so each part is checked. */
export function storedTheme(): Theme {
  const kept = read(storageKey);
  if (kept === null) {
    const old = schemes.find((s) => s.id === read(oldKey));
    if (!old) return following;
    return old.light ? { ...following, mode: "light", day: old.id } : { ...following, mode: "dark", night: old.id };
  }
  const parsed = parse(kept);
  return {
    mode: modes.find((m) => m === parsed?.mode) ?? following.mode,
    night: fits(parsed?.night, false) ? parsed.night : following.night,
    day: fits(parsed?.day, true) ? parsed.day : following.day,
  };
}

const prefersDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

/** Keeps the choice (in this browser only) and sets the scheme it means now on <html>. */
export function applyTheme(theme: Theme): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(theme));
    localStorage.removeItem(oldKey);
  } catch {
    // The theme still applies for this visit.
  }
  listeners.forEach((l) => l());
  const dark = theme.mode === "dark" || (theme.mode === "system" && prefersDark());
  document.documentElement.dataset.scheme = dark ? theme.night : theme.day;
}

/** One scheme, as the palette chooses it: it applies whatever the system prefers, as the night's or the day's. */
export function applyScheme(id: string): void {
  const scheme = schemes.find((s) => s.id === id);
  if (!scheme) return;
  const theme = storedTheme();
  applyTheme(scheme.light ? { ...theme, mode: "light", day: id } : { ...theme, mode: "dark", night: id });
}

/** The choice as `storedTheme` reads it, kept up to date with every `applyTheme`. */
export function useStoredTheme(): Theme {
  // A string as the snapshot: a new object on every read would never settle.
  const kept = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => JSON.stringify(storedTheme()),
  );
  return useMemo(() => JSON.parse(kept) as Theme, [kept]);
}

export function initScheme(): void {
  applyTheme(storedTheme());
  // Following the system, the night's and the day's theme take turns when it changes.
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    const theme = storedTheme();
    if (theme.mode === "system") applyTheme(theme);
  });
}
