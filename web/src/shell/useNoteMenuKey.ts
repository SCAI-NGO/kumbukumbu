// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef } from "react";
import { topDialog } from "../hooks/useDialog";
import { useEditor } from "../state/editor";

/** Shift+F10 or the context-menu key, every platform's key for a context menu. */
const isMenuKey = (e: KeyboardEvent) => e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey);

/**
 * Keeps the browser's own context menu away after the key: Windows raises it on the key's keyup, which a prevented
 * keydown doesn't stop. Only for a moment (until just after that keyup, else 500 ms), so a right click stays the
 * browser's. Answers how to stop at once.
 */
function swallowContextMenu(key: string) {
  const swallow = (e: Event) => e.preventDefault();
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key !== key) return;
    clearTimeout(timer);
    timer = setTimeout(disarm, 0);
  };
  const disarm = () => {
    clearTimeout(timer);
    document.removeEventListener("contextmenu", swallow, true);
    document.removeEventListener("keyup", onKeyUp, true);
  };
  let timer = setTimeout(disarm, 500);
  document.addEventListener("contextmenu", swallow, true);
  document.addEventListener("keyup", onKeyUp, true);
  return disarm;
}

/**
 * The open note's menu from the keyboard (Shift+F10, the context-menu key): the palette at the note's level (UX package
 * spec §9.2), which gives the focus back where it was when it closes, in the editor at the same caret. In the capture
 * phase, before the editor or the browser's own context menu; not over a dialog, the palette or another menu, and not
 * without a note.
 */
export function useNoteMenuKey(path: string | null) {
  const shown = useRef(path);
  shown.current = path;

  useEffect(() => {
    // One at a time, and none left behind by the shell.
    let disarm = () => {};
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isMenuKey(e) || e.isComposing || !shown.current) return;
      const { overlay, openPalette } = useEditor.getState();
      // The key held down, or pressed again, over the palette: not the browser's menu on top of it.
      if (overlay === "palette") {
        e.preventDefault();
        disarm();
        disarm = swallowContextMenu(e.key);
        return;
      }
      if (topDialog() || overlay !== "none" || document.querySelector('[role="menu"]')) return;
      // A result row of a query block opens its own note's menu (queries spec F8).
      if (document.activeElement?.closest("[data-row-menu]")) return;
      e.preventDefault();
      disarm();
      disarm = swallowContextMenu(e.key);
      openPalette("note");
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      disarm();
    };
  }, []);
}
