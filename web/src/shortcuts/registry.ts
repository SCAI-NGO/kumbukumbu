// SPDX-License-Identifier: AGPL-3.0-or-later
import { i18n } from "../i18n/i18n";
import type en from "../i18n/locales/en/shortcuts";
import { isMac } from "../palette/usePaletteShortcut";

/**
 * Every keyboard shortcut of the app, in one place: the shortcuts window lists these, and a shortcut added to the app
 * gets its line here in the same change. `Mod` is Ctrl, and ⌘ on a Mac; a shortcut that keeps Ctrl on a Mac too (where
 * ⌘ with that key is the browser's or the system's) writes `Ctrl`. A shortcut whose keys differ on a Mac, like replace
 * (⌘H hides the app there), gives them as `mac`. What it does is `shortcuts.does.<id>`. Only keys
 * that the common Western layouts (US, UK, German, French, Spanish, Italian, Nordic) type without AltGr: letters, digits,
 * F keys, arrows, and `.` (by its place: AZERTY's `:` key); not `` ` ``, `\`, `;` or brackets, which need AltGr or Shift
 * on some of them. One of `voice` is listed only where voice is offered: until then nothing may hint at it (voice spec, decision 2).
 */
export type Shortcut = { id: keyof typeof en.does; group: keyof typeof en.groups; keys: string[]; mac?: string[]; voice?: true };

export const shortcuts: Shortcut[] = [
  { id: "palette", group: "everywhere", keys: ["Mod", "P"] },
  { id: "console", group: "everywhere", keys: ["Mod", "J"] },
  { id: "find-vault", group: "everywhere", keys: ["Mod", "Shift", "F"] },
  { id: "shortcuts", group: "everywhere", keys: ["?"] },
  { id: "close", group: "everywhere", keys: ["Esc"] },
  { id: "tree", group: "layout", keys: ["Mod", "Shift", "E"] },
  { id: "side-panel", group: "layout", keys: ["Mod", "Shift", "O"] },
  { id: "graph", group: "layout", keys: ["Mod", "Shift", "G"] },
  { id: "pane", group: "layout", keys: ["Ctrl", "Alt", "← / →"] },
  // Tabs (ADR 0138): Ctrl+Tab and Ctrl+PageDown are the browser's.
  { id: "next-tab", group: "layout", keys: ["Alt", "Page Down"] },
  { id: "previous-tab", group: "layout", keys: ["Alt", "Page Up"] },
  { id: "note-menu", group: "notes", keys: ["Shift", "F10"] },
  { id: "row-menu", group: "notes", keys: ["Shift", "F10"] },
  { id: "tree-rename", group: "notes", keys: ["F2"] },
  { id: "tree-trash", group: "notes", keys: ["Del"] },
  { id: "open-in-tab", group: "notes", keys: ["Mod", "Click"] },
  { id: "open-beside", group: "notes", keys: ["Mod", "Alt", "Click"] },
  { id: "done", group: "notes", keys: ["Mod", "S"] },
  { id: "edit-block", group: "notes", keys: ["Alt", "Enter"] },
  { id: "present", group: "notes", keys: ["F5"] },
  { id: "present-here", group: "notes", keys: ["Shift", "F5"] },
  { id: "read-write", group: "notes", keys: ["Mod", "E"] },
  { id: "write-here", group: "notes", keys: ["Double-click"] },
  { id: "undo", group: "writeMode", keys: ["Mod", "Z"] },
  { id: "redo", group: "writeMode", keys: ["Mod", "Shift", "Z"] },
  { id: "heading", group: "writeMode", keys: ["Mod", "0 … 6"] },
  { id: "bold", group: "writeMode", keys: ["Mod", "B"] },
  { id: "italic", group: "writeMode", keys: ["Mod", "I"] },
  { id: "strike", group: "writeMode", keys: ["Mod", "Shift", "X"] },
  { id: "highlight", group: "writeMode", keys: ["Mod", "Shift", "H"] },
  { id: "inline-code", group: "writeMode", keys: ["Mod", "Shift", "C"] },
  { id: "link", group: "writeMode", keys: ["Mod", "K"] },
  { id: "bullet", group: "writeMode", keys: ["Mod", "Shift", "8"] },
  { id: "numbered", group: "writeMode", keys: ["Mod", "Shift", "7"] },
  { id: "checklist", group: "writeMode", keys: ["Mod", "Shift", "9"] },
  { id: "quote", group: "writeMode", keys: ["Mod", "Shift", "."] },
  { id: "callout", group: "writeMode", keys: ["Mod", "Shift", "L"] },
  { id: "attachment", group: "writeMode", keys: ["Mod", "Shift", "A"] },
  { id: "code-block", group: "writeMode", keys: ["Mod", "Alt", "C"] },
  { id: "properties", group: "writeMode", keys: ["Mod", "Shift", "M"] },
  { id: "emoji", group: "writeMode", keys: ["Mod", "."] },
  { id: "dictate", group: "writeMode", keys: ["Mod", "Shift", "D"], voice: true },
  { id: "clear", group: "writeMode", keys: ["Mod", "Shift", "Space"] },
  { id: "focus", group: "writeMode", keys: ["Mod", "Shift", "Enter"] },
  { id: "find", group: "writeMode", keys: ["Mod", "F"] },
  { id: "replace", group: "writeMode", keys: ["Ctrl", "H"], mac: ["⌥", "⌘", "F"] },
  { id: "find-next", group: "writeMode", keys: ["Enter / F3"] },
  { id: "find-previous", group: "writeMode", keys: ["Shift", "Enter / F3"] },
  { id: "move-lines", group: "writeMode", keys: ["Alt", "↑ / ↓"] },
  { id: "python-run", group: "pythonEditor", keys: ["Shift", "Enter"] },
  { id: "python-tab", group: "pythonEditor", keys: ["Ctrl", "M"] },
  { id: "python-run-next", group: "pythonReadMode", keys: ["Shift", "Enter"] },
  { id: "python-run-here", group: "pythonReadMode", keys: ["Mod", "Enter"] },
  { id: "palette-beside", group: "commandPalette", keys: ["Mod", "Enter"] },
  { id: "palette-star", group: "commandPalette", keys: ["Mod", "D"] },
  { id: "slide-next", group: "presentation", keys: ["Space / → / Page Down"] },
  { id: "slide-back", group: "presentation", keys: ["← / Page Up"] },
  { id: "slide-end", group: "presentation", keys: ["Esc"] },
  { id: "calendar-turn", group: "calendarGalleryLightbox", keys: ["← / →"] },
  { id: "lightbox-turn", group: "calendarGalleryLightbox", keys: ["← / →"] },
  { id: "gallery-pick", group: "calendarGalleryLightbox", keys: ["Mod", "Click"] },
];

/** The keys of shortcut `id` as this device writes them. */
export function keysOf(id: string): string[] {
  const shortcut = shortcuts.find((s) => s.id === id);
  if (!shortcut) throw new Error(`No shortcut ${id}`);
  const mac = isMac();
  return (mac && shortcut.mac ? shortcut.mac : shortcut.keys).map((k) => (k === "Mod" ? (mac ? "⌘" : "Ctrl") : k === "Click" || k === "Double-click" ? i18n.t(`shortcuts.keys.${k}`) : k));
}

/** `Ctrl+P`, for a title. */
export const labelOf = (id: string) => keysOf(id).join("+");
