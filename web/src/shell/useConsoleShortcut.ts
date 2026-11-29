// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { topDialog } from "../hooks/useDialog";
import { useOfflineMode } from "../offline/mode";
import { useWindows } from "../windows/store";

/** Ctrl+` on every system, as terminals in editors have it; on a Mac, Cmd+` already cycles the browser's windows. */
export const consoleShortcut = "Ctrl+`";

/**
 * Ctrl+` opens the console: by its place (`code`) too, where the key types something else or is a dead key. Over the
 * notes or a window, as the palette's shortcut; not over a dialog, a window locked on a secret, or offline, where the
 * console has no server to ask.
 */
export function useConsoleShortcut() {
  const navigate = useNavigate();
  const pathname = useRef("");
  pathname.current = useLocation().pathname;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key !== "`" && e.code !== "Backquote") return;
      const top = topDialog();
      if ((top && (top.dataset.frame === undefined || useWindows.getState().lock !== null)) || useOfflineMode.getState().offline) return;
      e.preventDefault();
      if (pathname.current !== "/console") navigate("/console");
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [navigate]);
}
