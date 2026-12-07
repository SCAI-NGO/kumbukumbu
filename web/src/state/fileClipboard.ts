// SPDX-License-Identifier: AGPL-3.0-or-later
import { create } from "zustand";

/** What Copy in the tree took: a note, a file or a folder, by its path. */
export type CopiedItem = { kind: "note" | "attachment" | "folder"; path: string };

/**
 * The tree's own clipboard (ADR 0103): Copy keeps the item, Paste in any folder of any vault copies it there, as often as
 * wanted. Kept in this tab only: the system clipboard holds text, and the item's path is no text to paste into a note.
 */
interface FileClipboardState {
  item: CopiedItem | null;
  copy(item: CopiedItem): void;
}

export const useFileClipboard = create<FileClipboardState>()((set) => ({
  item: null,
  copy: (item) => set({ item }),
}));
