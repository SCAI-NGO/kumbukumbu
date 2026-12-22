// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  AppWindow,
  ArrowDownUp,
  BookOpen,
  BookPlus,
  Bot,
  BotMessageSquare,
  BotOff,
  Brackets,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  CalendarX,
  Camera,
  ChevronsDownUp,
  ClipboardPaste,
  Columns2,
  Copy,
  CopyPlus,
  Download,
  Eye,
  FastForward,
  EyeOff,
  File,
  FilePlus,
  LayoutTemplate,
  Flag,
  FolderInput,
  FolderPlus,
  Globe,
  History,
  House,
  Images,
  Link,
  Link2,
  ListPlus,
  ListTodo,
  LocateFixed,
  Lock,
  LogOut,
  Pencil,
  Presentation,
  Printer,
  FileDown,
  RefreshCw,
  Search,
  Share2,
  SmilePlus,
  Sparkles,
  SquareKanban,
  Star,
  TableProperties,
  TextSearch,
  Trash,
  Trash2,
  TriangleAlert,
  Upload,
  UserRound,
  Users,
  Variable,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import type { MenuItem } from "../components/Menu";
import { i18n } from "../i18n/i18n";
import { shortcuts } from "../shortcuts/registry";

/** Where a menu is shown, and so which keys act there: the tree's focused row, or the open note. */
export type Place = "tree" | "note";

type Command = {
  icon: LucideIcon;
  /** Its block in a menu (spec §0.1). */
  group: "create" | "open" | "copy" | "organise" | "protect" | "publish" | "danger" | "tree" | "views" | "share";
  danger?: true;
  /** The shortcut that does the same (an id of the shortcuts window), and where it is bound. */
  key?: { shortcut: string; in: Place };
};

/**
 * Every command of a note's or file's menu, defined once (UX package spec §9.1): the tree's menu, the open note's menu,
 * Shift+F10 and the palette show it with the same label (the key `commands.<id>`), icon and key. `note.` acts on a note,
 * `file.` on a note or an attachment, `folder.` on a folder, `mark.` on a note, file or folder; Copy file path and Rename
 * or move… on a folder too. `drive.` acts on a drive's file.
 */
export const commands = {
  "folder.new-note": { icon: FilePlus, group: "create" },
  "folder.new-from-template": { icon: LayoutTemplate, group: "create" },
  "folder.new-folder": { icon: FolderPlus, group: "create" },
  "folder.upload": { icon: Upload, group: "create" },
  "folder.photo": { icon: Camera, group: "create" },
  // External notes into the folder, from one dialog, where the server offers a source (external notes design §5.1).
  "folder.add-from": { icon: BookPlus, group: "create" },
  // Its articles, from one dialog, as the vault's Update all articles… (mount vaults design §6).
  "folder.update-articles": { icon: RefreshCw, group: "open" },
  // The tree's own clipboard (ADR 0103): Copy keeps a note, file or folder, Paste copies it into a folder of any vault.
  "folder.paste": { icon: ClipboardPaste, group: "create" },
  // The folder's notes as one document to print or save as PDF (ADR 0131).
  "folder.manuscript": { icon: BookOpen, group: "open" },
  // A new tab next to the active one, in front (ADR 0138).
  "note.open-in-tab": { icon: AppWindow, group: "open" },
  "note.open-beside": { icon: Columns2, group: "open" },
  "note.graph": { icon: Waypoints, group: "open" },
  "note.find": { icon: TextSearch, group: "open" },
  // Not "History": the vault's History hub is another place (spec §9.2).
  "note.history": { icon: History, group: "open" },
  "note.blame": { icon: Users, group: "open" },
  // Every python block of the note in Read mode, in order (Python read mode spec §4).
  "note.run-python": { icon: FastForward, group: "open" },
  // The blocks whose kept output is out of date (kept output and runs spec §3).
  "note.run-python-stale": { icon: RefreshCw, group: "open" },
  // Opens or closes the note's Python variables panel (Python session tools spec §4).
  "note.python-variables": { icon: Variable, group: "open" },
  "note.present": { icon: Presentation, group: "open", key: { shortcut: "present", in: "note" } },
  // The browser's print dialog, which saves as PDF too (ADR 0094); no key of its own: Mod+P is the palette's.
  "note.print": { icon: Printer, group: "open" },
  // The properties box in Read mode, for every note on this device (W15).
  "note.hide-properties": { icon: TableProperties, group: "open" },
  "note.show-properties": { icon: TableProperties, group: "open" },
  // The note as a Jupyter notebook, kept outputs included, made in the page (ADR 0114).
  "note.export-ipynb": { icon: FileDown, group: "open" },
  "note.export-word": { icon: FileDown, group: "open" },
  "note.copy-wiki-link": { icon: Brackets, group: "copy" },
  "note.copy-markdown-link": { icon: Link, group: "copy" },
  "file.copy-web-address": { icon: Link2, group: "copy" },
  "file.copy": { icon: Copy, group: "copy" },
  "file.copy-path": { icon: File, group: "copy" },
  "note.copy-published-link": { icon: Globe, group: "copy" },
  "note.duplicate": { icon: CopyPlus, group: "organise" },
  "file.rename": { icon: FolderInput, group: "organise", key: { shortcut: "tree-rename", in: "tree" } },
  "note.favourite": { icon: Star, group: "organise" },
  "note.unfavourite": { icon: Star, group: "organise" },
  "note.flag": { icon: Flag, group: "organise" },
  "note.home": { icon: House, group: "organise" },
  // The caller's own read-only mark on a note or attachment (ADR 0147), a switch.
  "file.read-only": { icon: Lock, group: "protect" },
  // The caller's own Not for AI mark on a note or attachment (ADR 0148), a switch.
  "file.not-for-ai": { icon: BotOff, group: "protect" },
  "note.date": { icon: CalendarPlus, group: "organise" },
  "note.edit-date": { icon: CalendarClock, group: "organise" },
  "note.make-todo": { icon: ListTodo, group: "organise" },
  "note.make-appointment": { icon: CalendarCheck, group: "organise" },
  "note.remove-date": { icon: CalendarX, group: "organise" },
  "note.add-property": { icon: ListPlus, group: "organise" },
  // The note and a task for the agent (ADR 0100); the dialog shows where a hand-off stands.
  "note.handoff": { icon: BotMessageSquare, group: "organise" },
  "note.publish": { icon: Share2, group: "publish" },
  "mark.prevent-publishing": { icon: EyeOff, group: "publish" },
  "mark.allow-publishing": { icon: Eye, group: "publish" },
  // A drive's file (writing to drives design §9): each opens a dialog, as nothing on a drive is changed in passing.
  "drive.edit": { icon: Pencil, group: "open" },
  "drive.versions": { icon: History, group: "open" },
  "drive.delete": { icon: Trash2, group: "danger", danger: true },
  "folder.trash": { icon: Trash2, group: "danger", danger: true },
  // The toolbar's tools, in the vault menu where the row has no room for them (spec §3): the tree's, then the views.
  "tree.sort": { icon: ArrowDownUp, group: "tree" },
  "tree.reveal": { icon: LocateFixed, group: "tree" },
  "tree.collapse": { icon: ChevronsDownUp, group: "tree" },
  "vault.find": { icon: Search, group: "views" },
  "vault.calendar": { icon: CalendarDays, group: "views" },
  "vault.board": { icon: SquareKanban, group: "views" },
  // The vault's History hub (spec §4): its changes, activity, checkpoints, trash and fetch log in one window.
  "vault.history": { icon: History, group: "views" },
  // The vault menu's fixed part (spec §3).
  "vault.upload": { icon: Upload, group: "open" },
  "vault.add-from": { icon: BookPlus, group: "open" },
  "vault.update-articles": { icon: RefreshCw, group: "open" },
  "vault.gallery": { icon: Images, group: "open" },
  // The vault's model for Semantic search (spec §0.10, §11.8).
  "vault.semantic-search": { icon: Sparkles, group: "open" },
  "vault.trash": { icon: Trash, group: "open" },
  // Made from the template at once, so no ellipsis: that would promise a dialog.
  "vault.create-board": { icon: SquareKanban, group: "open" },
  "vault.share": { icon: Users, group: "share" },
  "vault.shared-with-you": { icon: UserRound, group: "share" },
  // Settings › Access with the new-access dialog, this vault pinned (spec §8).
  "vault.agent-access": { icon: Bot, group: "share" },
  "vault.connect-obsidian": { icon: Link2, group: "share" },
  // The caller's own read-only mark (ADR 0147), a switch.
  "vault.read-only": { icon: Lock, group: "protect" },
  "vault.favourite": { icon: Star, group: "organise" },
  "vault.unfavourite": { icon: Star, group: "organise" },
  "vault.icon": { icon: SmilePlus, group: "organise" },
  "vault.export": { icon: Download, group: "organise" },
  "vault.rename": { icon: Pencil, group: "organise" },
  "vault.delete": { icon: TriangleAlert, group: "danger", danger: true },
  "vault.leave": { icon: LogOut, group: "danger", danger: true },
  "file.trash": { icon: Trash2, group: "danger", danger: true, key: { shortcut: "tree-trash", in: "tree" } },
} satisfies Record<string, Command>;

export type CommandId = keyof typeof commands;

const hintOf = (shortcut: string) => shortcuts.find((s) => s.id === shortcut)?.keys.join("+");

/**
 * A command as a menu entry, shown `in` a place: its key only where it is bound (spec §12.1). The rest of `more` adds to
 * the entry, or overrides it.
 */
export function entry(id: CommandId, onSelect: () => void, { in: place, ...more }: Partial<MenuItem> & { in?: Place } = {}): MenuItem {
  const { key, ...command }: Command = commands[id];
  return { id, label: i18n.t(`commands.${id}`), ...command, onSelect, ...(key && key.in === place ? { hint: hintOf(key.shortcut) } : {}), ...more };
}
