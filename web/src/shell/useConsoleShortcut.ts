// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { topDialog } from "../hooks/useDialog";
import { useOfflineMode } from "../offline/mode";
import { withMod } from "../palette/usePaletteShortcut";
import { useWindows } from "../windows/store";

/**
 * Ctrl+J (Cmd+J on a Mac) opens the console, as Ctrl+J opens the panel with the terminal in VS Code: Ctrl+` of the
 * editors is a dead key or needs Shift on most layouts outside the US. Over the notes or a window, as the palette's
 * shortcut; not over a dialog, a window locked on a secret, or offline, where the console has no server to ask.
 */
export function useConsoleShortcut() {
  const navigate = useNavigate();
  const pathname = useRef("");
  pathname.current = useLocation().pathname;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!withMod(e, "j")) return;
      const top = topDialog();
      if ((top && (top.dataset.frame === undefined || useWindows.getState().lock !== null)) || useOfflineMode.getState().offline) return;
      e.preventDefault();
      if (pathname.current !== "/console") navigate("/console");
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [navigate]);
}
