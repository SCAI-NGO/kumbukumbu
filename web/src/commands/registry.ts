// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  ArrowDownUp,
  Bot,
  Brackets,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  CalendarX,
  Camera,
  ChevronsDownUp,
  Columns2,
  CopyPlus,
  Download,
  Eye,
  FastForward,
  EyeOff,
  File,
  FilePlus,
  Flag,
  FolderInput,
  FolderPlus,
  Globe,
  History,
  Images,
  Link,
  Link2,
  ListPlus,
  ListTodo,
  LocateFixed,
  LogOut,
  Pencil,
  Presentation,
  Search,
  Share2,
  Sparkles,
  SquareKanban,
  Star,
  TextSearch,
  Trash,
  Trash2,
  TriangleAlert,
  Upload,
  UserRound,
  Users,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import type { MenuItem } from "../components/Menu";
import { shortcuts } from "../shortcuts/registry";

/** Where a menu is shown, and so which keys act there: the tree's focused row, or the open note. */
export type Place = "tree" | "note";

type Command = {
  label: string;
  icon: LucideIcon;
  /** Its block in a menu (spec §0.1). */
  group: "create" | "open" | "copy" | "organise" | "publish" | "danger" | "tree" | "views" | "share";
  danger?: true;
  /** The shortcut that does the same (an id of the shortcuts window), and where it is bound. */
  key?: { shortcut: string; in: Place };
};

/**
 * Every command of a note's or file's menu, defined once (UX package spec §9.1): the tree's menu, the open note's menu,
 * Shift+F10 and the palette show it with the same label, icon and key. `note.` acts on a note, `file.` on a note or
 * an attachment, `folder.` on a folder, `mark.` on a note, file or folder; Copy file path and Rename or move… on a
 * folder too.
 */
export const commands = {
  "folder.new-note": { label: "New note here", icon: FilePlus, group: "create" },
  "folder.new-folder": { label: "New folder…", icon: FolderPlus, group: "create" },
  "folder.upload": { label: "Upload here…", icon: Upload, group: "create" },
  "folder.photo": { label: "Take photo", icon: Camera, group: "create" },
  "note.open-beside": { label: "Open beside", icon: Columns2, group: "open" },
  "note.graph": { label: "Open graph…", icon: Waypoints, group: "open" },
  "note.find": { label: "Find in note", icon: TextSearch, group: "open" },
  // Not "History": the vault's History hub is another place (spec §9.2).
  "note.history": { label: "Note history…", icon: History, group: "open" },
  "note.blame": { label: "Who wrote what", icon: Users, group: "open" },
  // Every python block of the note in Read mode, in order (Python read mode spec §4).
  "note.run-python": { label: "Run all Python blocks", icon: FastForward, group: "open" },
  "note.present": { label: "Start presentation…", icon: Presentation, group: "open", key: { shortcut: "present", in: "note" } },
  "note.copy-wiki-link": { label: "Copy wiki link", icon: Brackets, group: "copy" },
  "note.copy-markdown-link": { label: "Copy markdown link", icon: Link, group: "copy" },
  "file.copy-path": { label: "Copy file path", icon: File, group: "copy" },
  "note.copy-published-link": { label: "Copy published link", icon: Globe, group: "copy" },
  "note.duplicate": { label: "Duplicate", icon: CopyPlus, group: "organise" },
  "file.rename": { label: "Rename or move…", icon: FolderInput, group: "organise", key: { shortcut: "tree-rename", in: "tree" } },
  "note.favourite": { label: "Add to favourites", icon: Star, group: "organise" },
  "note.unfavourite": { label: "Remove from favourites", icon: Star, group: "organise" },
  "note.flag": { label: "Flag", icon: Flag, group: "organise" },
  "note.date": { label: "Add to calendar…", icon: CalendarPlus, group: "organise" },
  "note.edit-date": { label: "Edit date…", icon: CalendarClock, group: "organise" },
  "note.make-todo": { label: "Make it a to-do", icon: ListTodo, group: "organise" },
  "note.make-appointment": { label: "Just an appointment", icon: CalendarCheck, group: "organise" },
  "note.remove-date": { label: "Remove from calendar", icon: CalendarX, group: "organise" },
  "note.add-property": { label: "Add property…", icon: ListPlus, group: "organise" },
  "note.publish": { label: "Publish…", icon: Share2, group: "publish" },
  "mark.prevent-publishing": { label: "Prevent publishing", icon: EyeOff, group: "publish" },
  "mark.allow-publishing": { label: "Allow publishing", icon: Eye, group: "publish" },
  "folder.trash": { label: "Move to trash", icon: Trash2, group: "danger", danger: true },
  // The toolbar's tools, in the vault menu where the row has no room for them (spec §3): the tree's, then the views.
  "tree.sort": { label: "Sort…", icon: ArrowDownUp, group: "tree" },
  "tree.reveal": { label: "Show current note", icon: LocateFixed, group: "tree" },
  "tree.collapse": { label: "Collapse all", icon: ChevronsDownUp, group: "tree" },
  "vault.find": { label: "Find in this vault…", icon: Search, group: "views" },
  "vault.calendar": { label: "Calendar", icon: CalendarDays, group: "views" },
  "vault.board": { label: "Board", icon: SquareKanban, group: "views" },
  // The vault's History hub (spec §4): its changes, activity, checkpoints, trash and fetch log in one window.
  "vault.history": { label: "History…", icon: History, group: "views" },
  // The vault menu's fixed part (spec §3).
  "vault.upload": { label: "Upload…", icon: Upload, group: "open" },
  "vault.gallery": { label: "Gallery", icon: Images, group: "open" },
  // The vault's model for Semantic search (spec §0.10, §11.8).
  "vault.semantic-search": { label: "Semantic search…", icon: Sparkles, group: "open" },
  "vault.trash": { label: "Trash", icon: Trash, group: "open" },
  // Made from the template at once, so no ellipsis: that would promise a dialog.
  "vault.create-board": { label: "Create board", icon: SquareKanban, group: "open" },
  "vault.share": { label: "Share…", icon: Users, group: "share" },
  "vault.shared-with-you": { label: "Shared with you…", icon: UserRound, group: "share" },
  // Settings › Access with the new-access dialog, this vault pinned (spec §8).
  "vault.agent-access": { label: "Agent access…", icon: Bot, group: "share" },
  "vault.connect-obsidian": { label: "Connect Obsidian…", icon: Link2, group: "share" },
  "vault.favourite": { label: "Add to favourites", icon: Star, group: "organise" },
  "vault.unfavourite": { label: "Remove from favourites", icon: Star, group: "organise" },
  "vault.export": { label: "Export as ZIP…", icon: Download, group: "organise" },
  "vault.rename": { label: "Rename vault…", icon: Pencil, group: "organise" },
  "vault.delete": { label: "Delete vault…", icon: TriangleAlert, group: "danger", danger: true },
  "vault.leave": { label: "Leave this vault…", icon: LogOut, group: "danger", danger: true },
  "file.trash": { label: "Move to trash", icon: Trash2, group: "danger", danger: true, key: { shortcut: "tree-trash", in: "tree" } },
} satisfies Record<string, Command>;

export type CommandId = keyof typeof commands;

const hintOf = (shortcut: string) => shortcuts.find((s) => s.id === shortcut)?.keys.join("+");

/**
 * A command as a menu entry, shown `in` a place: its key only where it is bound (spec §12.1). The rest of `more` adds to
 * the entry, or overrides it.
 */
export function entry(id: CommandId, onSelect: () => void, { in: place, ...more }: Partial<MenuItem> & { in?: Place } = {}): MenuItem {
  const { key, ...command }: Command = commands[id];
  return { id, ...command, onSelect, ...(key && key.in === place ? { hint: hintOf(key.shortcut) } : {}), ...more };
}
