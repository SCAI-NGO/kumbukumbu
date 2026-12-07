// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useState, useSyncExternalStore } from "react";

const storageKey = "kumbu.propertiesOpen";

function stored(): boolean {
  try {
    return localStorage.getItem(storageKey) === "open";
  } catch {
    return false;
  }
}

/**
 * Whether the properties box of a note whose header says it in words is open: one choice per device for all such
 * notes, folded unless chosen. Storage may be blocked, so every access is guarded.
 */
export function useStoredOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(stored);
  const set = useCallback((next: boolean) => {
    setOpen(next);
    try {
      if (next) localStorage.setItem(storageKey, "open");
      else localStorage.removeItem(storageKey);
    } catch {
      // Not kept: the choice holds until the note is left.
    }
  }, []);
  return [open, set];
}

const hiddenKey = "kumbu.propertiesHidden";
const listeners = new Set<() => void>();
let hidden: boolean | null = null;

/** Whether Read mode hides the properties box above every note (W15, ADR 0116): one choice per device. */
export function propertiesHidden(): boolean {
  if (hidden === null) {
    try {
      hidden = localStorage.getItem(hiddenKey) === "hidden";
    } catch {
      hidden = false;
    }
  }
  return hidden;
}

/** Hides or shows the properties box in Read mode, for every view that shows or toggles it. */
export function setPropertiesHidden(next: boolean) {
  hidden = next;
  try {
    if (next) localStorage.setItem(hiddenKey, "hidden");
    else localStorage.removeItem(hiddenKey);
  } catch {
    // Kept for this page only.
  }
  listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** `propertiesHidden`, as it changes. */
export const usePropertiesHidden = () => useSyncExternalStore(subscribe, propertiesHidden);

/** Forgets what this page holds, for tests. */
export function resetPropertiesHidden() {
  hidden = null;
}
