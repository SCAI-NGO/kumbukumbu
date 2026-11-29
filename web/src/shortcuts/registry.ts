// SPDX-License-Identifier: AGPL-3.0-or-later
import { isMac } from "../palette/usePaletteShortcut";

/**
 * Every keyboard shortcut of the app, in one place: the shortcuts window lists these, and a shortcut added to the app
 * gets its line here in the same change. `Mod` is Ctrl, and ⌘ on a Mac; a shortcut that keeps Ctrl on a Mac too (where
 * ⌘ with that key is the browser's or the system's) writes `Ctrl`.
 */
export type Shortcut = { id: string; group: string; keys: string[]; does: string };

export const shortcuts: Shortcut[] = [
  { id: "palette", group: "Everywhere", keys: ["Mod", "P"], does: "Open the command palette" },
  { id: "console", group: "Everywhere", keys: ["Ctrl", "`"], does: "Open the console" },
  { id: "shortcuts", group: "Everywhere", keys: ["?"], does: "Show these shortcuts" },
  { id: "close", group: "Everywhere", keys: ["Esc"], does: "Close a window, dialog or menu" },
  { id: "tree", group: "Layout", keys: ["Mod", "\\"], does: "Show or hide the file tree" },
  { id: "side-panel", group: "Layout", keys: ["Mod", "Shift", "\\"], does: "Show or hide the side panel" },
  { id: "graph", group: "Layout", keys: ["Mod", "Shift", "G"], does: "Show or hide the graph" },
  { id: "pane", group: "Layout", keys: ["Ctrl", "Alt", "← / →"], does: "Go to the left or right pane (split view)" },
  { id: "note-menu", group: "Notes", keys: ["Shift", "F10"], does: "Open the note's menu (or the menu key)" },
  { id: "open-beside", group: "Notes", keys: ["Mod", "Alt", "Click"], does: "Open a link in the right pane (split view)" },
  { id: "done", group: "Notes", keys: ["Mod", "S"], does: "Save and leave Write mode" },
  { id: "edit-block", group: "Notes", keys: ["Alt", "Enter"], does: "Edit the table or formula at the caret (Write mode)" },
  { id: "present", group: "Notes", keys: ["F5"], does: "Start the presentation (Read mode)" },
  { id: "present-here", group: "Notes", keys: ["Shift", "F5"], does: "Start the presentation at the slide in view" },
  { id: "palette-beside", group: "Command palette", keys: ["Mod", "Enter"], does: "Open the note in the right pane (split view)" },
  { id: "palette-star", group: "Command palette", keys: ["Mod", "D"], does: "Star or unstar the highlighted row" },
  { id: "slide-next", group: "Presentation", keys: ["Space / → / Page Down"], does: "The next slide" },
  { id: "slide-back", group: "Presentation", keys: ["← / Page Up"], does: "The slide before" },
  { id: "slide-end", group: "Presentation", keys: ["Esc"], does: "End the presentation" },
  { id: "calendar-turn", group: "Calendar, gallery and lightbox", keys: ["← / →"], does: "The week or month before or after" },
  { id: "lightbox-turn", group: "Calendar, gallery and lightbox", keys: ["← / →"], does: "The file before or after, in the lightbox" },
  { id: "gallery-pick", group: "Calendar, gallery and lightbox", keys: ["Mod", "Click"], does: "Pick several files in the gallery" },
];

/** The keys of shortcut `id` as this device writes them. */
export function keysOf(id: string): string[] {
  const shortcut = shortcuts.find((s) => s.id === id);
  if (!shortcut) throw new Error(`No shortcut ${id}`);
  const mac = isMac();
  return shortcut.keys.map((k) => (k === "Mod" ? (mac ? "⌘" : "Ctrl") : k));
}

/** `Ctrl+P`, for a title. */
export const labelOf = (id: string) => keysOf(id).join("+");
