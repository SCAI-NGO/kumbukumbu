# Kumbu² 0.9.0 — UX package: menus, dialogs, History hub

**Status:** agreed in design review, 2026-12-04
**Scope:** desktop. Mobile turns these menus into modals with the existing mechanism; the order, groups and labels below apply there unchanged.
**Not in this package:** explorer toolbar, editor, command palette (Ctrl+P) and unified search. Those are a separate review.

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
- Shortcut hints right-aligned in mono, muted, only for keys Kumbu² binds (§10).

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
- **Move to trash**: the entry shows the count in muted text, `{n} files` or `empty`, the same number the tree shows next to the folder (§10.3).
  - Empty folder: no confirmation, straight to the trash, Undo toast.
  - Non-empty folder: inline confirmation inside the menu: title "Move “{folder}” to trash?", breakdown "{a} notes, {b} attachments{, c subfolders}", buttons "Cancel" and a red "Move {n} files to trash". After it, the toast "“{folder}” and {n} files moved to trash · Undo".
  - In the trash the folder is **one entry**; restoring it restores the whole subtree.
- **Folder unpublishable** applies to everything inside, notes added later included (§10.2).

### Folder lifecycle — data model

Folders were derived from note paths: deleting the last file silently deleted the folder. That stops.

- **Every folder holds the folder marker `.vaultkeep`** (decision below), written whenever a folder comes into being: by "New folder…", a note or file written into a new folder, a move, a copy, an upload, sync and WebDAV.
- The marker is hidden in the tree, not counted in the tree's count, the menu's count or confirmations, hidden from the console's `ls`, excluded from search, semantic search, recent changes and activity entries, and moved, trashed and restored with its folder.
- Deleting the last file in a folder leaves the folder in place, without a prompt.
- Migration: a marker for every existing folder that has none. Idempotent.

**Decision (2026-12-04): `.vaultkeep` in every folder, not a new `.folder.md`.** The empty `.vaultkeep` marker already exists (it kept folders made with "New folder…"); WebDAV and the Obsidian plugin know it, and the plugin is frozen. A marker in every folder, rather than one written only when a folder would otherwise vanish, gives one simple invariant: a folder exists because its marker does. Folder properties in frontmatter, the reason for `.folder.md`, are not needed today. Recorded in an ADR with the change.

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

## 9. Cross-cutting checklist

- [ ] Ellipsis: one character `…`, no preceding space, only where a dialog follows
- [ ] Destructive buttons and entries: the danger token; disabled state neutral grey
- [ ] Accent only for primary actions in all surfaces touched here
- [ ] Toast component with Undo (note and folder trash)
- [ ] Flag swatch row is one shared component (note menu, Recent changes, History › Changes)
- [ ] Access levels named Read / Write / Maintain everywhere

---

## 10. Open points, resolved from the code

1. **Shortcuts.** Menus show only keys Kumbu² binds. Ctrl+N is the browser's, Ctrl+H is replace and Ctrl+Shift+C inline code in Write mode, and Ctrl+Enter opens beside only in the command palette: those hints are left out. "Find in this vault…" shows the existing Ctrl+Shift+F. F2 (rename or move) and Del (move to trash) are bound on the focused tree row, the keys every file manager uses.
2. **Folder unpublishable** is inherited today: a mark covers every path below it (`covered` in `web/src/api/publications.ts`, the same rule on the server), notes added later included, and marks follow their folder when it moves. Nothing to change.
3. **The tree's count** is the folder's notes and attachments, recursively, without markers. The menu and the confirmation use the same count.
4. Toolbar, editor, command palette (Ctrl+P) and unified search: a separate review, not in 0.9.0.

## Theme tokens

`danger` is each scheme's red (its `flag-red`), `danger-solid` (`#d13f3f`) with `on-danger` (white) the solid button: the review's `#dc4a4a` gives white text a contrast of 4.1:1, under the 4.5:1 that WCAG AA asks of normal text; `#d13f3f` gives 4.7:1. `raised` is the neutral selected state, the scheme's text mixed 10 % into its raised surface.
