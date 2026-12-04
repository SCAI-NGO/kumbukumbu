# Kumbu² 0.9.0 — UX package: menus, dialogs, History hub

**Status:** agreed in design review, 2026-12-04
**Scope:** desktop. Mobile turns these menus into modals with the existing mechanism; the order, groups and labels below apply there unchanged.
**Not in this package:** explorer toolbar and editor. Those are a separate review. (§9, the command registry and the palette, joined the package the same day.)

---

## 0. Principles (apply everywhere)

These are the rules behind every change below. When something in this spec is ambiguous, decide by these.

1. **Group, don't cut.** Menus are sorted into blocks separated by dividers. Same block order in every context menu: *open/view → copy → organise → publish → danger*.
2. **Danger sits last, alone, in red.** Destructive entries are the last item, after a divider, in the theme's danger token, hover with a red-tinted background. Never the accent colour.
3. **Ellipsis means "a dialog follows".** `…` (single character, no space before it) only on entries that open a dialog or picker. An entry whose behaviour depends on state changes its label accordingly ("Move to trash" vs "Move to trash…").
4. **Show state.** Toggles show their current state (check mark or dynamic label). Selection is shown with a check or ring; hover and focus with a background. Never the same visual for both.
5. **Ask only when something can be lost.** Anything that lands in the trash gets no confirmation, only an Undo toast. Confirmation is for bulk deletes (non-empty folders), removing people, and hard deletes.
6. **Confirm buttons name verb and quantity.** "Move 4 files to trash", "Remove Frank", "Delete DavTest". Never "OK" or "Continue" for destructive actions.
7. **One icon, one meaning.** No two entries share an icon.
8. **Several doors, one room.** A menu entry may open a larger surface (Settings, History hub) directly at the relevant tab, with the current context preselected.
9. **Accent colour is for the primary action only.** Selected tabs, segmented controls and filter chips use a neutral raised state, not the accent. *(Applied in the surfaces this package touches; a global sweep can follow.)*
10. **Same vocabulary everywhere.** Access levels are **Read · Write · Maintain** in Share, Access, keys, apps and WebDAV alike. "Write" implies read.
11. **What needs doing comes first.** In every list, actionable items (open invitations, changed published copies, people waiting for confirmation) are on top; finished history is collapsed ("28 used · 3 expired ›").
12. **No empty filters.** A filter or status chip with 0 entries is not shown.
13. **Status only when it says something.** If every item is "Active", no item shows "Active"; a status pill appears for the exceptions.

---

## 1. Note context menu

```
Open beside
Open graph…
───────────────────────────────────
Copy wiki link                              → [[0.1.0]]
Copy markdown link                          → [0.1.0](/Project/Versions/0.1.0.md)
Copy file path                              → /Work/Project/Versions/0.1.0.md
───────────────────────────────────
Rename or move…                F2
Flag   ● ● ● ● ● ○ │ ✓ ! │ ⊘                (inline swatch row)
Add to calendar…
───────────────────────────────────
Publish…                       🔒 when blocked
Prevent publishing / Allow publishing       (toggle, dynamic label)
───────────────────────────────────
Move to trash                  Del          (red)
```

- **Copy wiki link**: renamed from "Copy link". Icon `[[ ]]`. Markdown link keeps the chain icon, file path gets a file icon.
- **Flag swatch row** replaces the Flag modal as the primary way to flag: six colour swatches (Red, Green, Blue, Purple, Yellow, White), divider, Done (✓) and Important (!), divider, No flag (⊘). One click sets the flag and closes the menu; the current flag shows a ring. Hit target ≥ 24 px per swatch; `aria-label` and tooltip with the flag name. The Flag dialog stays as a keyboard fallback; in it, the current flag is marked with a check, not with the focus background. Digits 1–8 select.
- **Publishing**: the toggle label is dynamic: "Prevent publishing" (eye-off icon) when publishable, "Allow publishing" (eye icon) when not. When unpublishable, "Publish…" is disabled, shows a lock icon at the right and the tooltip "This note is marked as unpublishable"; no "(unpublishable)" suffix.
- **Move to trash** replaces "Delete note". No confirmation; a toast "“{name}” moved to trash · Undo" for about 6 s.
- Shortcut hints right-aligned in mono, muted, only for keys Kumbu² binds (§12).

Acceptance: five blocks with dividers in this order; flagging from the menu takes one click, the current flag visible as a ring in the menu and as an icon in the tree; the unpublishable state shows in the menu label, the disabled Publish with its lock, and eye-off in the tree; Move to trash has no dialog and its Undo restores the note in place.

---

## 2. Folder context menu and folder lifecycle

```
New note here
New folder…
Upload here…
───────────────────────────────────
Copy file path                              → /Work/Project/Versions
───────────────────────────────────
Rename or move…                F2
───────────────────────────────────
Prevent publishing / Allow publishing
───────────────────────────────────
Move to trash…        4 files               (non-empty, red)
Move to trash         empty                 (empty, red, no ellipsis)
```

- **Copy file path** added: the address agents use.
- **Move to trash**: the entry shows the count in muted text, `{n} files` or `empty`, the same number the tree shows next to the folder (§12.3).
  - Empty folder: no confirmation, straight to the trash, Undo toast.
  - Non-empty folder: inline confirmation inside the menu: title "Move “{folder}” to trash?", breakdown "{a} notes, {b} attachments{, c subfolders}", buttons "Cancel" and a red "Move {n} files to trash". After it, the toast "“{folder}” and {n} files moved to trash · Undo".
  - In the trash the folder is **one entry**; restoring it restores the whole subtree.
- **Folder unpublishable** applies to everything inside, notes added later included (§12.2).

### Folder lifecycle — data model

Folders were derived from note paths: deleting the last file silently deleted the folder. That stops.

- **Every folder holds the folder marker `.vaultkeep`** (decision below), written whenever a folder comes into being: by "New folder…", a note or file written into a new folder, a move, a copy, an upload, sync and WebDAV.
- The marker is hidden in the tree, not counted in the tree's count, the menu's count or confirmations, hidden from the console's `ls`, excluded from search, semantic search, recent changes and activity entries, and moved, trashed and restored with its folder.
- Deleting the last file in a folder leaves the folder in place, without a prompt.
- Migration: a marker for every existing folder that has none. Idempotent.

**Decision (2026-12-04): `.vaultkeep` in every folder, not a new `.folder.md`** ([ADR 0072](../../adr/0072-every-folder-holds-its-marker.md)). The empty `.vaultkeep` marker already exists (it kept folders made with "New folder…"); WebDAV and the Obsidian plugin know it, and the plugin is frozen. A marker in every folder, rather than one written only when a folder would otherwise vanish, gives one simple invariant: a folder exists because its marker does. Folder properties in frontmatter, the reason for `.folder.md`, are not needed today. Recorded in an ADR with the change.

---

## 3. Vault menu — priority+ overflow

Fixed part, always present:

```
Upload…
Gallery
Search by meaning…
Trash                                        → History hub at Trash
───────────────────────────────────
Share…
Agent access…                                → Settings › Access, new-access dialog, this vault preselected
Connect Obsidian…
Keep offline                    ✓            (state visible)
───────────────────────────────────
Export as ZIP…
Rename vault…
───────────────────────────────────
Delete vault…                                (red, own warning icon, not the trash icon)
```

Overflow part, dynamic, on top: whatever the explorer toolbar cannot show appears at the top of this menu, in toolbar order, in two groups, each followed by a divider.

| Toolbar item | Menu label | Group | Priority (higher stays longer) |
|---|---|---|---|
| + New note | — | — | never hidden |
| New folder | New folder… | tree | 3 |
| Sort | Sort… | tree | 1 |
| Locate | Show current note | tree | 1 |
| Collapse | Collapse all | tree | 1 |
| Search | Find in this vault… | views | 2 |
| Calendar | Calendar | views | 2 |
| Board | Board | views | 2 |
| History (clock) | History… | views | 2 |

- One priority number per toolbar item plus a `ResizeObserver` on the toolbar. Nothing appears twice.
- The toolbar's clock opens the History hub (tab Changes), not the global Recent changes.
- Removed from the vault menu: Recent changes (→ bottom bar, §7), Activity, Checkpoints, Fetch log (→ History hub, §4), New note here (always in the toolbar), Find, Calendar, Board, Collapse, New folder (toolbar, or overflow).
- Entries the review didn't list keep their place by the principles: Create board and Discreet beside their kin, Shared with you… beside Share…, Leave this vault… in the danger block.

Acceptance: wide explorer, the fixed entries and no overflow block; medium (New note and New folder visible), the overflow shows the tree group (Sort, Show current note, Collapse all) and the views group (Find, Calendar, Board, History); narrowest (only New note), New folder… joins the tree group; Trash and Delete vault have different icons; Keep offline shows a check when on.

---

## 4. History hub (new)

One modal, the same pattern as Settings (sidebar and content), titled "History · {vault}".

| Tab | Content | Notes |
|---|---|---|
| **Changes** | Files changed in this vault, newest first, with path, author, time; flag filter (the swatch row) | the vault's Recent changes |
| **Activity** | The Activity feed, compact rows: actor · summary · time; dot colour per actor type (you, agent, member) | |
| **Checkpoints** | Unchanged content. Button "Make checkpoint" | |
| **Trash** | See below | count in the sidebar |
| — divider — | | |
| **Fetch log** | The Fetch log; status as a coloured pill (200 green, `not_allowed` / `not_permitted` red); period as chips | audit, not restore |

**Trash tab** (replaces the Trash modal): intro "Kept for 30 days, then gone for good. Restore puts it back where it was."; "Empty trash…" top right as a red ghost button; rows, not cards: icon · title · `path` · who · days left; **Restore** is the visible button per row (accent outline); **Delete permanently** is a quiet icon button (trash icon, tooltip "Delete permanently…") with its confirmation, never with Restore's weight.

Doors: the vault menu's "History…" (or the toolbar's clock) → Changes; the vault menu's "Trash" → Trash; Undo toasts may offer "View in trash" → Trash.

---

## 5. Delete vault dialog

Keep the existing copy. Changes:

- Title "Delete {vault} forever?" with a red warning icon.
- **Impact box** under the text: "{n} notes · {n} files · {n} in trash · {n} checkpoints"; who loses access: the members' names "(3 members)". A shared vault takes others' access with it: this must be visible.
- Escape hatch: "Want a copy first? **Export as ZIP…**".
- Field order: name first, then password (the signature, right before the button).
- Name label in normal case: "Type `DavTest` to confirm" with the name as a mono chip; the match is case-sensitive; a green check when it matches, a red border once the input can no longer match.
- Button "Delete {vault}": neutral grey while disabled, red with white text once the name matches and the password isn't empty. Never the accent.
- Default focus: Cancel.

---

## 6. Share dialog

Invitations are links (who it is for, role, expiry, optional confirmation). Role changes apply immediately. Roles: Read, Write, Maintain.

```
Share DavTest                      4 people · 1 pending        ✕
Invite someone with a link that expires.     [Create invite link…]
──────────────────────────────────────────────────────────────────
┌ anna.k opened your link “Anna”                 [Decline] [Let in] ┐   ← only if any wait for confirmation
└ Wants Write access · waiting for your OK                          ┘
(C) chris (you)        Created this vault                    Owner
(T) testy              Member since 14 Nov            [Write ▾]  (remove)
(F) Frank              Member since 22 Nov · 2 API keys [Write ▾] (remove)
PENDING                                                       ← only if any
(B) Link “Ben”         Write · not opened yet · expires in 7 days   [Copy link] ✕
──────────────────────────────────────────────────────────────────
Changes apply right away. Agents connect via Agent access…
```

- **Invite at the top**: "Create invite link…" (primary) opens the existing invite dialog, renamed "Create invite link", with principle 9 on its segmented controls and a neutral grey disabled button.
- **Waiting for confirmation** is a highlighted block at the top with "Let in" and "Decline".
- **Rows, not cards**: avatar (initial), name, one muted meta line, role select, remove icon. The owner row first, without select or remove.
- **Remove** (icon, tooltip "Remove from vault…") confirms inline in the row: "Remove {name} from {vault}?" and the consequence, "Their access ends now. Their notes stay in the vault." or, with keys, "Their access ends now, and their {n} API keys for this vault stop working."; buttons Cancel and a red "Remove {name}".
- **Pending** lists open links: "Link “{who it is for}”", role, "not opened yet", expiry; "Copy link" and withdraw (✕).
- No status filter chip for a status with 0 entries; no name filter below about 8 people.
- No "Done" button: changes apply immediately, ✕ closes, the footer says "Changes apply right away."
- Footer link "Agent access…", the same door as in the vault menu.

---

## 7. Recent changes — global

- Moves out of the vault menu into the bottom bar, directly under "What's on" (both span all vaults), then a divider, then "Me…", "Settings…". The lone `?` becomes "Help".
- Vault filter: "All vaults" first; only the selected chip is filled, the others neutral.
- Flag filter: the swatch row (a second click clears; a "Clear" chip when active).
- The list grouped by time: "Today", "Yesterday", "Last week", … as small mono headers. Each row: icon · title · `path` · who; the vault as a chip on the right.
- Empty state: "Nothing changed here lately."

---

## 8. Settings › Access and "Agent access…"

**Access page**: intro "Everything that opens your vaults without you signing in: agents, apps and drives."; tabs API keys · Apps · WebDAV with counts, neutral selected state; one hint per tab ("For agents that run on a machine: Claude Code, scripts." / "For apps that sign in through OAuth: claude.ai, ChatGPT." / "For file managers and sync tools: Dolphin, Finder, rclone."); a toolbar row with the hint, sort as a small select ("Newest first" / "Least recently used") and the primary button at normal width ("New key" / "Connect an app" / "New share"); the list as compact rows (name, kind badge, vault summary in plain text, meta: created · last used · expiry, "⋯" for Copy, How to connect, Revoke…); revoked and expired entries collapsed at the end: "▸ {n} revoked or expired".

**Unified "new access" dialog**, replacing the three create dialogs: title "Give an agent access" (from the vault menu) or the kind's title; "How does it connect?" as three cards, **App** (claude.ai, ChatGPT, other OAuth apps) · **API key** (Claude Code, scripts, CLI tools) · **Drive** (WebDAV for Dolphin, Finder, rclone), App by default from "Agent access…"; a name field with a kind-specific placeholder, "Instructions for Claude" for App; a **vault matrix** with one row per vault and radio columns None · Read · Write · Maintain (Maintain in coral, the others accent) and the hint "Write is enough for most agents. Maintain also changes the vault's structure: folders, names, settings."; from a vault menu, that vault pinned first, highlighted, marked "from menu", preset to Write; expiry as a segmented control with the neutral selected state; "May fetch from the web" for API keys only; the primary button by kind, "Connect app" / "Create key" / "Create share", neutral grey while disabled.

---

## 9. Command registry and command palette (Ctrl+P / Shift+F10)

### 9.1 One command registry

Every command is defined **once**: id, label, icon, group, scope (`global` / `vault` / `note` / `folder` / `settings`), shortcut, keywords, an availability predicate (e.g. "publishable") and whether it opens a scope (drills down). The note menu (§1), the folder menu (§2), the vault menu with its overflow (§3) and the palette are views of the registry: a new command shows up everywhere, with the same label, icon and shortcut. Today the explorer's note menu and the Shift+F10 menu have diverged; the registry makes that impossible. The "…" menus stay dropdown menus beside their object; **Shift+F10 opens the palette** at the note's level.

### 9.2 Scope stack

```
Kumbu²                          ← Ctrl+P opens here (top level)
  › {Vault}                     ← vault level = vault menu
    › {Note}                    ← note level = note menu; Shift+F10 opens here
  › Settings                    ← settings pages
```

- The current path is shown as breadcrumb tokens inside the search field ("Kumbu² › Work › Plan"); each token is clickable. Rows that open a level show a trailing `›`.
- **Top level** (empty input), as keyboard-navigable rows: *Open notes* (every open note, drills into it) · *Vaults* (drills into the vault) · *Create* (New note, New vault…) · *Go to* (What's on, Recent changes, Settings ›).
- **Vault level:** *Open* (Board, Calendar, Gallery, History…, Trash) · *Notes in {vault}* (recent, drill) · *Manage* (Share {vault}…, Agent access…, Upload…, New note here, New folder…, Export as ZIP…, Rename vault…) · *Danger* (Delete vault…).
- **Note level** (= the Shift+F10 menu, the order of §1 plus the editor's extras): *View* (Find in note, Start presentation…, Open beside, Open graph…) · *History* (**Note history…**, renamed from "History" so it doesn't clash with the vault's History hub; Who wrote what) · *Copy* · *Organise* (Rename or move…, Duplicate, Add to favourites, Flag…, Add to calendar…, Add property…) · *Publish* · *Danger* (Move to trash, red).

### 9.3 Keyboard

↑/↓ move the selection (the first row selected by default); ↵ runs the selected command or opens its level; Tab opens the selected row's level; ⇧↵ opens a note beside; ⌫ on an empty input goes up one level; Esc clears the input, and on an empty input closes. A footer bar shows these keys.

### 9.4 Search

- Typing filters the current level first. Below it, "Elsewhere" ("Everywhere" at the top level) shows up to five matches from all levels: notes, vaults, and vault and note actions with their object in the label ("Share Work…").
- The last row, always: "Search note contents for “{q}”" (full text, as today).
- **Titles, not paths**: a title starting with the query, then a word of it starting with the query, then a title containing it. The path is shown, not searched (today "share" lists every note of a vault whose name holds "share").
- Settings pages are settings, not commands: their own group, labelled with their section ("Access › API keys").
- Groups are capped at about four rows, with "Show all {n}" for a large level.

### 9.5 Acceptance

- [ ] Ctrl+P on an empty input shows the top level, all of it reachable with ↑↓
- [ ] Shift+F10 opens at the note's level with the full breadcrumb; ⌫ climbs to the vault, then the top
- [ ] "share" offers "Share {vault}…" and lists no note just because its vault's name holds "share"
- [ ] Every entry of the §1–3 menus is in the palette with the same label and shortcut
- [ ] The note level's history entry reads "Note history…"

**Decisions (2026-12-04).** The registry comes before the folder and vault menus, so those are built as its views from the start; the note menu of §1 (built first) becomes its note scope. The folder level in the stack (Vault › Folder › Note) is optional and left out of 0.9.0. Shortcuts follow §12.1: only keys Kumbu² binds are shown.

---

## 10. Lists: one building block for every list

**Rule:** every list in Kumbu² is built from the same two components, `ListView` and `ListRow`, over one `DataItem` shape. Lists are migrated to them, not restyled one by one.

### 10.1 DataItem

```ts
interface DataItem {
  id: string;
  icon?: IconName | { avatar: string };   // an icon, or an initial
  title: string;                           // the thing's own name, never a path
  meta?: string;                           // one muted line: path, dates, counts, who
  status?: { label: string; tone: "neutral" | "warn" | "danger" | "ok" };  // only when it says something (§0.13)
  primaryAction?: Action;                  // the one action people come for
  actions?: Action[];                      // everything else, in the "⋯" menu (from the command registry, §9)
  tags?: string[];
  group?: string;                          // a section header (a vault's name, say)
  archived?: boolean;                      // into the collapsed history section (§0.11)
  searchText?: string;                     // more to search; title, meta and tags always are
  sortKeys?: Record<string, string | number>;
}
```

### 10.2 ListRow

```
[icon/avatar]  Title                       [status pill]  [primary action]  [⋯]
               muted meta line
```

- One row per item: no cards, no buttons stacked under the item.
- The primary action is an accent button when it is *the* thing to do now ("Update copy"), a ghost button otherwise ("Copy link").
- Destructive actions live in "⋯" (or as a quiet icon) and confirm **inline in the row**, with the consequence spelled out (Share §6, Fetching below).

### 10.3 ListView

Top to bottom:

1. **Header:** the list's title, its count, the page's primary action at normal width ("Invite…", "Add a site…"); never a full-width button.
2. **Search, always.** Its placeholder names the things ("Search users"); `/` focuses it. It searches title, meta, tags and `searchText`, ranked as in §9.4 (title first). Small lists filter in the browser; large ones (users, notes) ask the server, with the same UI.
3. **Filters:** status filters only with at least one item (§0.12). **Tag filters appear by themselves when any item has tags**: one chip per tag with its count, several at once; tags combine with OR, and with the search with AND; selected chips in the neutral selected state (§0.9).
4. **Sections:** by `group` where set; actionable items first (§0.11).
5. **History:** archived items collapsed at the end, "{n} used · {n} expired ›".
6. **Paging:** above about 50 items, pages ("1–50 of 312 ‹ ›") or a virtual scroll.
7. **Empty states:** one line saying what would appear here; with a search, "No {things} match “{q}”."

Keyboard: `/` search, ↑↓ rows, ↵ the primary action, Shift+F10 or the context key opens the row's "⋯".

### 10.4 Table variant

The same `DataItem`s with the same search and filters, as a table with sortable column headers (a click sorts, a second reverses, an arrow shows the direction). For lists where people **compare** items: Admin › Users now, any list with three or more numeric or date attributes.

### 10.5 Lists to migrate

| List | Notes |
|---|---|
| Admin › Users | **Table.** Columns: User (name and @handle), Role, Vaults, Storage (a bar "used of limit", red above 80 %), Last active, ⋯ (Set storage limit…, Make admin, Deactivate…). The per-user storage form and its "Set" button go; changes apply at once. The `Kumbu:Deletions:Path` notice becomes a warning callout in plain words with "How to set it". |
| Admin › Invitations | Title is the invitation's note, its type (User, Admin) a badge. Open ones first, with "expires in {n} days", "Copy link", ⋯ Revoke…. Used and expired collapsed; a used row shows "used {date} by @user" (a link). |
| Me › Published | Grouped by vault; the title, not the path; meta: folder · snapshot · linked notes. **Changed since the snapshot: on top, pill "Changed", primary "Update copy".** Up to date: "Copy link". ⋯: Open public page, Unpublish…. The green dot and "Up to date" go. |
| Settings › Fetching | Row: the domain (mono), a badge "Bearer …1379", meta the usage line, "Edit…", a remove icon with the inline confirmation "Agents can no longer fetch from it. The stored key is deleted." "your notes included" highlighted as a caution. "Fetches of my apps" becomes "Fetch log, all vaults". |
| Share (§6), Access (§8), History hub (§4), Recent changes (§7) | Designed in this style already: built on `ListView` and `ListRow`. |
| Every other list | Migrated as it is touched. |

### 10.6 Acceptance

- [ ] Every list renders through `ListView` and `ListRow` (or the table variant)
- [ ] Every list has a search
- [ ] Tag chips appear exactly when at least one item has tags
- [ ] No status or tag chip with a count of 0
- [ ] Archived items collapsed at the end; actionable ones on top

**Decision (2026-12-04).** `ListView` comes right after the palette and before the History hub, Recent changes, Share and Access, so those are built on it from the start; the four lists of §10.5 move onto it in the pull request after. "Every other list" is migrated as it is touched, not in 0.9.0.

---

## 11. Cross-cutting checklist

- [ ] Ellipsis: one character `…`, no preceding space, only where a dialog follows
- [ ] Destructive buttons and entries: the danger token; disabled state neutral grey
- [ ] Accent only for primary actions in all surfaces touched here
- [ ] Toast component with Undo (note and folder trash)
- [ ] Flag swatch row is one shared component (note menu, Recent changes, History › Changes)
- [ ] Access levels named Read / Write / Maintain everywhere

---

## 12. Open points, resolved from the code

1. **Shortcuts.** Menus show only keys Kumbu² binds. Ctrl+N is the browser's, Ctrl+H is replace and Ctrl+Shift+C inline code in Write mode, and Ctrl+Enter opens beside only in the command palette: those hints are left out. "Find in this vault…" shows the existing Ctrl+Shift+F. F2 (rename or move) and Del (move to trash) are bound on the focused tree row, the keys every file manager uses.
2. **Folder unpublishable** is inherited today: a mark covers every path below it (`covered` in `web/src/api/publications.ts`, the same rule on the server), notes added later included, and marks follow their folder when it moves. Nothing to change.
3. **The tree's count** is the folder's notes and attachments, recursively, without markers. The menu and the confirmation use the same count.
4. **Folder level in the palette**: optional, left out of 0.9.0.
5. Toolbar and editor: a separate review, not in 0.9.0.

## Theme tokens

`danger` is each scheme's red (its `flag-red`), `danger-solid` (`#d13f3f`) with `on-danger` (white) the solid button: the review's `#dc4a4a` gives white text a contrast of 4.1:1, under the 4.5:1 that WCAG AA asks of normal text; `#d13f3f` gives 4.7:1. `raised` is the neutral selected state, the scheme's text mixed 10 % into its raised surface.
