// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";
import { isFindVaultKey } from "../find/keys";
import { topDialog } from "../hooks/useDialog";
import { useEditor } from "../state/editor";
import { useWindows } from "../windows/store";

/**
 * Ctrl+Shift+F (Cmd+Shift+F on a Mac) opens the search sheet in Text mode, to find and replace across a vault: in the
 * capture phase, ahead of Write mode's text and its find bar (whose own keys want Shift up, so they leave this one
 * alone). Pressed again in Text mode, it goes back to the Find field. Over the notes, a window or the sheet itself, as
 * the palette's key is; not over another dialog, nor over a window locked on a secret.
 */
export function useFindVaultShortcut() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isFindVaultKey(e)) return;
      const { overlay, searchMode, setOverlay, setSearchMode } = useEditor.getState();
      const top = topDialog();
      if (overlay !== "search" && top && (top.dataset.frame === undefined || useWindows.getState().lock !== null)) return;
      e.preventDefault();
      // Already open: back to the Find field, its text selected, as the find bar's key does. Otherwise the field takes
      // the focus as Text mode comes in.
      const find = overlay === "search" && searchMode === "text" ? document.querySelector<HTMLInputElement>("[data-text-find]") : null;
      if (find) {
        find.focus();
        find.select();
        return;
      }
      setSearchMode("text");
      setOverlay("search");
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
