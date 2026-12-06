// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useSyncExternalStore } from "react";

/**
 * How large the interface and the text are (i18n and text size design §4), kept in this browser only, as the theme:
 * a phone and a desktop want different ones. The zoom scales every rem (index.css); the reader's and Write mode's text
 * are in pixels at 100 %, so the zoom scales them too.
 */
export interface TextSize {
  zoom: number;
  reader: number;
  write: number;
}

export const zooms = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;
export const readerSizes = { min: 13, max: 26 } as const;
export const writeSizes = { min: 12, max: 24 } as const;
export const defaultTextSize: TextSize = { zoom: 1, reader: 16, write: 16 };

const storageKey = "kumbu.textSize";
const listeners = new Set<() => void>();

const within = (value: unknown, { min, max }: { min: number; max: number }, fallback: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : fallback;

function read(): Partial<Record<keyof TextSize, unknown>> | null {
  try {
    return JSON.parse(localStorage.getItem(storageKey) ?? "null") as Partial<Record<keyof TextSize, unknown>> | null;
  } catch {
    // Not ours, or no storage: as if nothing were chosen.
    return null;
  }
}

/** The choice, each part checked: storage may be blocked or hold anything. */
export function storedTextSize(): TextSize {
  const kept = read();
  return {
    zoom: zooms.find((z) => z === kept?.zoom) ?? defaultTextSize.zoom,
    reader: within(kept?.reader, readerSizes, defaultTextSize.reader),
    write: within(kept?.write, writeSizes, defaultTextSize.write),
  };
}

function show({ zoom, reader, write }: TextSize): void {
  const style = document.documentElement.style;
  style.setProperty("--ui-zoom", String(zoom));
  style.setProperty("--reader-size", `${reader / 16}rem`);
  style.setProperty("--write-size", `${write / 16}rem`);
}

/** Keeps the choice and applies it at once. */
export function applyTextSize(size: TextSize): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(size));
  } catch {
    // It still applies for this visit.
  }
  show(size);
  listeners.forEach((l) => l());
}

export function initTextSize(): void {
  show(storedTextSize());
}

export function useStoredTextSize(): TextSize {
  const kept = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => JSON.stringify(storedTextSize()),
  );
  return useMemo(() => JSON.parse(kept) as TextSize, [kept]);
}
