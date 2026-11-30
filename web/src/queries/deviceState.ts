// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";
import { vaultOf } from "../api/paths";
import { keepsChoices } from "../state/deviceChoices";

const PREFIX = "kumbu.query.";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/**
 * A choice kept on this device only (R1's sort, a group collapsed): in the browser's storage, by a key naming the note
 * and the view (`<kind>:<path>#<view>`). Without storage (a private window), and for a discreet vault, it lasts as long
 * as the page (state/deviceChoices.ts).
 */
export function useDeviceState<T>(key: string, fallback: T): [T, (value: T) => void] {
  const [state, setState] = useState(() => ({ key, value: read(key, fallback) }));
  // Another note or view: its own choice.
  const current = state.key === key ? state.value : read(key, fallback);
  useEffect(() => {
    if (state.key !== key) setState({ key, value: read(key, fallback) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = (value: T) => {
    setState({ key, value });
    if (!keepsChoices(vaultOf(key.slice(key.indexOf(":") + 1)))) return;
    try {
      // The fallback again (a group opened again): no key is left behind.
      if (value === null || JSON.stringify(value) === JSON.stringify(fallback)) localStorage.removeItem(PREFIX + key);
      else localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      // Kept for this page only.
    }
  };
  return [current, set];
}
