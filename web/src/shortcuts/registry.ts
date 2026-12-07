// SPDX-License-Identifier: AGPL-3.0-or-later
import { isMac } from "../palette/usePaletteShortcut";

/**
 * Every keyboard shortcut of the app, in one place: the shortcuts window lists these, and a shortcut added to the app
 * gets its line here in the same change. `Mod` is Ctrl, and ⌘ on a Mac; a shortcut that keeps Ctrl on a Mac too (where
 * ⌘ with that key is the browser's or the system's) writes `Ctrl`. A shortcut whose keys differ on a Mac, like replace
 * (⌘H hides the app there), gives them as `mac`. Only keys that the common Western layouts (US, UK, German, French,
 * Spanish, Italian, Nordic) type without AltGr: letters, digits, F keys, arrows, and `.` (by its place: AZERTY's `:` key); not `` ` ``, `\`, `;` or
 * brackets, which need AltGr or Shift on some of them.
 */
export type Shortcut = { id: string; group: string; keys: string[]; mac?: string[]; does: string };

export const shortcuts: Shortcut[] = [
  { id: "palette", group: "Everywhere", keys: ["Mod", "P"], does: "Open the command palette" },
  { id: "console", group: "Everywhere", keys: ["Mod", "J"], does: "Open the console" },
  { id: "find-vault", group: "Everywhere", keys: ["Mod", "Shift", "F"], does: "Find and replace across a vault" },
  { id: "shortcuts", group: "Everywhere", keys: ["?"], does: "Show these shortcuts" },
  { id: "close", group: "Everywhere", keys: ["Esc"], does: "Close a window, dialog or menu" },
  { id: "tree", group: "Layout", keys: ["Mod", "Shift", "E"], does: "Show or hide the file tree" },
  { id: "side-panel", group: "Layout", keys: ["Mod", "Shift", "O"], does: "Show or hide the side panel" },
  { id: "graph", group: "Layout", keys: ["Mod", "Shift", "G"], does: "Show or hide the graph" },
  { id: "pane", group: "Layout", keys: ["Ctrl", "Alt", "← / →"], does: "Go to the left or right pane (split view)" },
  { id: "note-menu", group: "Notes", keys: ["Shift", "F10"], does: "Open the note's menu (or the menu key)" },
  { id: "row-menu", group: "Notes", keys: ["Shift", "F10"], does: "On a query's result row: open that note's menu" },
  { id: "tree-rename", group: "Notes", keys: ["F2"], does: "Rename or move the note or file whose row has the focus in the tree" },
  { id: "tree-trash", group: "Notes", keys: ["Del"], does: "Move the note or file whose row has the focus in the tree to the trash" },
  { id: "open-beside", group: "Notes", keys: ["Mod", "Alt", "Click"], does: "Open a link in the right pane (split view)" },
  { id: "done", group: "Notes", keys: ["Mod", "S"], does: "Save and leave Write mode" },
  { id: "edit-block", group: "Notes", keys: ["Alt", "Enter"], does: "Edit the table, formula or python block at the caret (Write mode)" },
  { id: "present", group: "Notes", keys: ["F5"], does: "Start the presentation (Read mode)" },
  { id: "present-here", group: "Notes", keys: ["Shift", "F5"], does: "Start the presentation at the slide in view" },
  { id: "read-write", group: "Notes", keys: ["Mod", "E"], does: "Switch between Read and Write" },
  { id: "write-here", group: "Notes", keys: ["Double-click"], does: "Start Write at the text clicked, in Read mode" },
  { id: "undo", group: "Write mode", keys: ["Mod", "Z"], does: "Undo" },
  { id: "redo", group: "Write mode", keys: ["Mod", "Shift", "Z"], does: "Redo" },
  { id: "heading", group: "Write mode", keys: ["Mod", "0 … 6"], does: "Paragraph, or heading 1 to 6" },
  { id: "bold", group: "Write mode", keys: ["Mod", "B"], does: "Bold" },
  { id: "italic", group: "Write mode", keys: ["Mod", "I"], does: "Italic" },
  { id: "strike", group: "Write mode", keys: ["Mod", "Shift", "X"], does: "Strikethrough" },
  { id: "highlight", group: "Write mode", keys: ["Mod", "Shift", "H"], does: "Highlight" },
  { id: "inline-code", group: "Write mode", keys: ["Mod", "Shift", "C"], does: "Inline code" },
  { id: "link", group: "Write mode", keys: ["Mod", "K"], does: "Link" },
  { id: "bullet", group: "Write mode", keys: ["Mod", "Shift", "8"], does: "Bullet list" },
  { id: "numbered", group: "Write mode", keys: ["Mod", "Shift", "7"], does: "Numbered list" },
  { id: "checklist", group: "Write mode", keys: ["Mod", "Shift", "9"], does: "Checklist" },
  { id: "quote", group: "Write mode", keys: ["Mod", "Shift", "."], does: "Quote" },
  { id: "callout", group: "Write mode", keys: ["Mod", "Shift", "L"], does: "Choose a callout" },
  { id: "attachment", group: "Write mode", keys: ["Mod", "Shift", "A"], does: "Attach a file" },
  { id: "code-block", group: "Write mode", keys: ["Mod", "Alt", "C"], does: "Code block" },
  { id: "properties", group: "Write mode", keys: ["Mod", "Shift", "M"], does: "Add properties to a note without them" },
  { id: "clear", group: "Write mode", keys: ["Mod", "Shift", "Space"], does: "Clear formatting" },
  { id: "focus", group: "Write mode", keys: ["Mod", "Shift", "Enter"], does: "Focus mode" },
  { id: "find", group: "Write mode", keys: ["Mod", "F"], does: "Find in the note" },
  { id: "replace", group: "Write mode", keys: ["Ctrl", "H"], mac: ["⌥", "⌘", "F"], does: "Find and replace in the note" },
  { id: "find-next", group: "Write mode", keys: ["Enter / F3"], does: "The next match (in the find bar)" },
  { id: "find-previous", group: "Write mode", keys: ["Shift", "Enter / F3"], does: "The match before" },
  { id: "python-run", group: "Python editor", keys: ["Shift", "Enter"], does: "Run the block" },
  { id: "python-tab", group: "Python editor", keys: ["Ctrl", "M"], does: "Let Tab move the focus instead of indenting, or indent again" },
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
  return (mac && shortcut.mac ? shortcut.mac : shortcut.keys).map((k) => (k === "Mod" ? (mac ? "⌘" : "Ctrl") : k));
}

/** `Ctrl+P`, for a title. */
export const labelOf = (id: string) => keysOf(id).join("+");
