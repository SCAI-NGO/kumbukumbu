// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { topDialog } from "../hooks/useDialog";

const typing = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/** ? shows the shortcuts: over the notes only, never in a field being typed in, over a dialog or a window. */
export function useShortcutsKey() {
  const navigate = useNavigate();
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.closest?.(typing) || topDialog()) return;
      e.preventDefault();
      navigate("/shortcuts");
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [navigate]);
}
