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
10. **Same vocabulary everywhere.** Access levels are **Read · Write · Maintain** in Share, Access, keys, apps and WebDAV alike. "Write" implies read. The meaning-based search is called **Semantic search** everywhere (menus, palette, settings, help), the exact search **Find**; where both meet in one search field, the toggle reads `Exact · Semantic`.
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
- Shortcut hints right-aligned in mono, muted, only for keys Kumbu² binds (§13).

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
- **Move to trash**: the entry shows the count in muted text, `{n} files` or `empty`, the same number the tree shows next to the folder (§13.3).
  - Empty folder: no confirmation, straight to the trash, Undo toast.
  - Non-empty folder: inline confirmation inside the menu: title "Move “{folder}” to trash?", breakdown "{a} notes, {b} attachments{, c subfolders}", buttons "Cancel" and a red "Move {n} files to trash". After it, the toast "“{folder}” and {n} files moved to trash · Undo".
  - In the trash the folder is **one entry**; restoring it restores the whole subtree.
- **Folder unpublishable** applies to everything inside, notes added later included (§13.2).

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
| **Access** | Access events for this vault: role changes, removals, people leaving, invitations accepted; Me › Access history (§11.6) filtered to this vault | moved out of Settings › Vaults ("Shared vaults") |
| — divider — | | |
| **Fetch log** | The Fetch log; status as a coloured pill (200 green, `not_allowed` / `not_permitted` red); period as chips | audit, not restore |

**Trash tab** (replaces the Trash modal): intro "Kept for 30 days, then gone for good. Restore puts it back where it was."; "Empty trash…" top right as a red ghost button; rows, not cards: icon · title · `path` · who · days left; **Restore** is the visible button per row (accent outline); **Delete permanently** is a quiet icon button (trash icon, tooltip "Delete permanently…") with its confirmation, never with Restore's weight.

Doors: the vault menu's "History…" (or the toolbar's clock) → Changes; the vault menu's "Trash" → Trash; Undo toasts may offer "View in trash" → Trash.

**Decisions in the build (PR 10).**

- The hub is a window with an address per tab, `/history/{vault}/changes` … `/fetch-log`, as Settings and Me are: a link opens it at a tab, the tab survives a reload, and like the fetch log's address before it, the address names the vault, so it goes with the vault when that is hidden again (`neutralWindow.ts`). `/fetches/{vault}` leads to its tab; `/fetches` stays the window "Fetch log, all vaults".
- **Access** comes with Me › Access history (§11.6, PR 17), which it filters; until then the hub has five tabs.
- Activity and Checkpoints are their sheets as they were, in place (`InPlace`): a step of one (a comparison, a restore's preview) keeps its title and its way back, and what they open (a note, the lightbox, a checkpoint) takes the window's place.
- Changes is Recent changes with every other vault switched off, on `ListView` with the server's search, and its flag chips; the global Recent changes stays where it is until §7 (PR 11).
- The vault menu keeps only Trash, as §3 has it; History… is the toolbar's clock, and its entry in ⋯ when the row is narrow. The palette's vault level lists History… among the vault's views; it is no favourite, as the server keeps no kind for it.
- "View in trash" on the Undo toast is left out: the toast's Undo already brings the note back.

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

### Decisions in the build (PR 12)

- **A dialog of its own**, not `ConfirmTyped` with options: twelve other confirmations use that one, and none needs the impact box, the escape hatch, the case-sensitive match or the field order turned round. Keeping them apart keeps both simple.
- **The counts come from what the web app already asks**: the tree (notes, and every other file as a file), the trash's entries, the checkpoints, and the vault's access list for the members. No new endpoint. A count not yet answered reads "…"; a failed one stays "…" rather than holding the dialog up.
- **Members means access now**: the active memberships by their names. An invitation not taken up loses nothing; keys, apps and shares are the API key sentence's, as before. With no member, the line isn't there.
- **Export as ZIP… takes the dialog's place** and Cancel or the export brings the question back, as it was typed: one dialog at a time, no stacking.
- **Case-sensitive, red once it can't match:** what is typed is red as soon as it is no beginning of the name (`Dav` is fine, `Davt` isn't). The server's check is unchanged; the stricter one is the dialog's.
- **Cancel's focus wins over iOS's keyboard.** The field was focused for iOS to raise the keyboard at once; for a step that can't be undone, the safe default comes first, and one tap on the field raises it.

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

### Decisions in the build (PR 13)

- **No Copy link on a pending link.** The server keeps only a hash of an invitation's secret; the link is shown once, when it is made, as before. A pending row offers its ✕ to withdraw, and a new link is a new invitation.
- **Removing asks in the row, and the re-encryption follows.** The old revoke dialog's "Also re-encrypt" checkbox goes: the row asks "Remove Bob from DavTest?" with its consequence, and once removed, the same offer a departure gets ("Bob left DavTest …", Re-encrypt DavTest…) shows below the list. The server lists only members who left by themselves there, so the dialog adds whoever it removed itself. The order is the same as before: the access ends first, the re-encryption runs on request.
- **The members' keys and apps as a count.** A row's meta says "Member since 30 Oct · 1 app and 2 API keys", and the removal's consequence counts them the same way. When each was last used moves to Access history (PR 17), where it is about access rather than people.
- **`ListView` with the search from nine people on** (`searchFrom`), and an optional `question` for an inline removal whose label alone doesn't say it ("Remove Bob from DavTest?"). The role select is the row's badge.
- **The owner's row comes first**, by her username and "(you)", with no select and no remove icon.
- **Focus on Create invite link… when it opens.** Let in can't take it at first: it waits for the server to name whoever opened the link.
- **Agent access… opens Settings › Access** until its dialog comes with PR 14.
- **Segmented controls take the neutral raised state** (§0.9) in the shared `segmentClass`, so the API key, WebDAV share and PIN dialogs change with it. The invite dialog's primary buttons are grey while they can't be pressed.
- **Write, not "Read and write"**, in Share and the invite dialog (§0.10). Keys, apps and WebDAV shares follow with PR 14.

---

## 7. Recent changes — global

- Moves out of the vault menu into the bottom bar, directly under "What's on" (both span all vaults), then a divider, then "Me…", "Settings…". The lone `?` becomes "Help".
- Vault filter: "All vaults" first; only the selected chip is filled, the others neutral.
- Flag filter: the swatch row (a second click clears; a "Clear" chip when active).
- The list grouped by time: "Today", "Yesterday", "Last week", … as small mono headers. Each row: icon · title · `path` · who; the vault as a chip on the right.
- Empty state: "Nothing changed here lately."

### Decisions in the build (PR 11)

- **One vault at a time.** "Only the selected chip is filled" reads as a single choice: All vaults, or one vault, which sends every other vault the answer listed as `skip`. Pressed again, a vault lets go and All vaults is chosen. The earlier chips that switched several vaults off each are gone; nobody reached for "all but two" that the search and the History hub's Changes don't serve better.
- **Any flag goes from these two lists.** The swatch row has no "any"; the tree's Find by name keeps Any flag, where it finds what is marked at all. Changes in the History hub takes the same row and the same time headers, so the two lists read alike.
- **The 500 newest, paged by the list.** The page asks the server for its maximum (500) and ListView pages through them 50 at a time, as Changes does; "Show more" goes. Older changes are a search away.
- **Time headers:** Today and Yesterday by the calendar, then Last week (7 days back), Last month (30 days), Older. Each row still says how long ago, as a header covers a span.
- **A row opens with Open** (and Enter on the row), as everywhere on ListView; the title is no link any more.
- **Help says what it is**, in words, its title naming the keyboard shortcuts it shows for now.

---

## 8. Settings › Access and "Agent access…"

**Access page**: intro "Everything that opens your vaults without you signing in: agents, apps and drives."; tabs API keys · Apps · WebDAV with counts, neutral selected state; one hint per tab ("For agents that run on a machine: Claude Code, scripts." / "For apps that sign in through OAuth: claude.ai, ChatGPT." / "For file managers and sync tools: Dolphin, Finder, rclone."); a toolbar row with the hint, sort as a small select ("Newest first" / "Least recently used") and the primary button at normal width ("New key" / "Connect an app" / "New share"); the list as compact rows (name, kind badge, vault summary in plain text, meta: created · last used · expiry, "⋯" for Copy, How to connect, Revoke…); revoked and expired entries collapsed at the end: "▸ {n} revoked or expired".

**Unified "new access" dialog**, replacing the three create dialogs: title "Give an agent access" (from the vault menu) or the kind's title; "How does it connect?" as three cards, **App** (claude.ai, ChatGPT, other OAuth apps) · **API key** (Claude Code, scripts, CLI tools) · **Drive** (WebDAV for Dolphin, Finder, rclone), App by default from "Agent access…"; a name field with a kind-specific placeholder, "Instructions for Claude" for App; a **vault matrix** with one row per vault and radio columns None · Read · Write · Maintain (Maintain in coral, the others accent) and the hint "Write is enough for most agents. Maintain also changes the vault's structure: folders, names, settings."; from a vault menu, that vault pinned first, highlighted, marked "from menu", preset to Write; expiry as a segmented control with the neutral selected state; "May fetch from the web" for API keys only; the primary button by kind, "Connect app" / "Create key" / "Create share", neutral grey while disabled.

### Decisions in the build (PR 14a)

The Access page alone; the unified dialog follows in its own pull request, and until then the three create dialogs and their reveals stay as they are.

- **The tabs count what still opens something.** A revoked or expired entry is history, not access, so "API keys 2" counts neither; the count appears once its list is in. The selected tab is the neutral raised state (§0.9).
- **The toolbar takes the list's header.** The tab already names the list and counts it, so `ListView` gains `toolbar`, a row in place of its header: the hint, the sort select (only with more than one entry, as before) and the accent button at its own width. The search stays below it, as on every list (§10.6).
- **"Newest first" is the default order**, by when an entry was made; "Least recently used" is the earlier order (never used first, then the oldest use), kept to find what to revoke. The old order, oldest made first, goes: the newest is what one has just made and looks for.
- **The vaults are a line of their own, under the name.** `DataItem` gains `detail`, a line between the title and the meta that wraps where the meta is cut: the vault summary must be read whole. Rights read Read · Write · Maintain (§0.10), in plain text, Maintain no longer in the warning colour; a capped right reads "Garden: Write, acts as Read", the long form ("while you can only read Garden") left to the dialogs that choose it; "may publish" stays after its right.
- **The mixed-vault warning keeps its whole sentence**, below the vaults, on the few rows it concerns: it is a security caution whose reason is the point, and a pill would only say that something is wrong. A WebDAV share's lost vault says so in the same place.
- **A connection's state is a pill only where it says something** (§0.13): "Waiting for the app" neutral, "Needs reconnect" in the warning tone, which also puts the row first (§0.11); "Connected" goes without saying. Why it needs a reconnect starts the meta line ("Its rights were changed; use Reconnect in the app"); why a revoked one ended follows its date in the history ("revoked 6 Oct 2026: the app disconnected"). The app it signed in from ("Claude · claude.ai", "· self-registered") is the row's badge, as "Obsidian device" is a key's.
- **The two switches go into ⋯, as ticked entries.** "List skills in the instructions" (off: Hint only) and "May fetch from the web" (only where the server fetches) are menu checkboxes (§0.4), switched at once as before; a refusal shows above the list. They are set once and rarely changed, and a select and a switch on every row were what made the rows cards.
- **⋯ holds what each kind offers today:** an app's Copy address, Change rights… and the switches, a key's switches (none for an Obsidian device), a share's How to connect; Revoke… last, in red, with its dialog as before. An app's address is no longer shown in the row: Copy address puts it on the clipboard, and a copy that fails says so. Keys have nothing to copy: the key is shown once.
- **Revoked and expired entries are the list's history**, collapsed at the end ("2 revoked or expired ›"), without a ⋯. A refusal's link (`#key-<id>`, `#app-<id>`) still lands on its row: `DataItem` gains `anchor`, the row's element id. It only ever names a live entry, which is never in the collapsed history.

### Decisions in the build (PR 14b)

The unified dialog (`routes/NewAccessDialog.tsx`) replaces the three create dialogs; the server's API is unchanged.

- **The dialog lives on the Access page, and every "Agent access…" leads there.** The vault menu, the palette's vault level (which shows the vault menu's entries) and the Share dialog's footer all open Settings › Access › Apps with the dialog for their vault. The result steps (the key shown once, the app's address, the share's password) and their leave guards were built for that page; a second home for them in the shell would have doubled them.
- **The vault goes in the history entry's state, not the address**, and is taken out once read. A discreet vault's name never lands in an address or the browser's history list, and neither Back and Forward nor a reload opens the dialog again.
- **The title stays with the door.** Opened for a vault, it reads "Give an agent access" whichever kind is chosen; from a tab's button it is the kind's title ("New API key", "Connect an app", "New WebDAV share") and follows the kind chosen, as the primary button does ("Create key", "Connect app", "Create share").
- **Switching the kind keeps what was entered**: the name, the rights and the expiry. A drive is offered neither May publish nor May fetch from the web, and sends neither; a refusal from the kind before is cleared.
- **What it makes is shown on its own tab.** A share made from the keys tab moves the page to WebDAV and shows its password there, the tabs away until done, as before. The page holds the secret in component state only; the tabs only list.
- **The vault from the menu is marked "from menu" from every door.** The palette's vault level is the vault menu shown elsewhere, and the Share dialog is opened from that menu; one mark is simpler than three.
- **Until the person chooses, the dialog proposes:** Read on the vault Skills for an app or a key (not for a drive, as before), and Write on the vault it was opened for. Her first choice takes over, whatever the kind or the vault list does after.
- **The hint names what Maintain really adds.** The review's "folders, names, settings" is not what the server keeps from Write: Write already makes folders and renames notes; Maintain adds the vault's structure, the board's columns and checkpoints (`AccessLevel`). The hint reads "Write is enough for most agents. Maintain also changes the vault's structure: the board's columns, checkpoints." It stands under every matrix, so the sentence under a row chosen at Maintain goes.
- **The matrix is the one control for rights on access**, also in an app's Change rights…: radios in the accent, Maintain's in the warning colour (Kumbu's coral), a row per vault with its owner where it is shared. The rights read Read · Write · Maintain (§0.10). A share's "Label" is its "Name" here too; the server still takes it as `label`.
- **Agent access… is in the menu of every vault she sees**, her own or one shared with her: a credential's right on a shared vault is capped at her role, as before, and the matrix says so. Its icon is a bot, used nowhere else (§0.7).
- **The primary button is neutral grey while it can't be pressed**, as in the invite dialog (§6).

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

**Decisions (2026-12-04).** The registry comes before the folder and vault menus, so those are built as its views from the start; the note menu of §1 (built first) becomes its note scope. The folder level in the stack (Vault › Folder › Note) is optional and left out of 0.9.0. Shortcuts follow §13.1: only keys Kumbu² binds are shown.

**Decisions in the build (PR 7).** The top level keeps the favourites and the recent notes above the four groups: both are there today, and a level that drops them would take a habit away. Only the open note has a level of its own, since its menu is the one the shell holds; another note in "Notes in {vault}" opens. Groups are capped only while searching: a level's own blocks are short and shown whole. Search takes the query as one phrase over titles (a note's title, a command's label, a vault's name); the note's place stays beside it. The vault menu's entries and dialogs are one hook (`useVaultMenu`), so the tree's ⋯ and the palette's vault level are the same entries, and the palette's dialogs outlive it in the shell.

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
[icon/avatar]  Title                       [control]  [primary action]  [⋯]
               muted meta line
               [badge] [status pill]
```

- One row per item: no cards, no buttons stacked under the item.
- Badges and the status pill sit under the text, wrapping as they need, not beside the title (2026-12-12): beside it they squeezed the title to "Claude …" and broke an app's vaults one per line at settings width and on the phone. A control of the row's own (a role select, Ask, Later) stays at the row's end with its actions.
- The meta line wraps rather than being cut (2026-12-12): cut, it hid the second half of what it says, such as why an app has to reconnect ("A vault was re-encrypted; use Reconn…").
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

**Decisions in the build (PR 8).**

- `actions` are the menu's own entries (`MenuItem`, from the command registry), not a second `Action` shape: the row's "⋯" is the same `Menu` every other "⋯" is, so it gets its blocks, switches and offline dimming for free.
- A destructive action has a field of its own, `removal` (its label, its consequence, what it runs), shown as the quiet icon and confirmed inline; one per item is all §10.5 asks for.
- A status chip is offered only where choosing it leaves something out: with every item "Changed", a "Changed" chip filters nothing (§0.12).
- The search ranks with the palette's `titleRank`, so a list and the palette answer the same query alike; meta, tags and `searchText` rank after every title match.
- The rows are a list of focusable items, not a grid: ↑↓ move between rows, Tab reaches the buttons within one. Shift+F10 and the context key open its "⋯".

**Decisions in the build (PR 9).**

- `DataItem` gains three fields the four lists need: `mono` (a domain's title), `badge` (a key's "Bearer …1379", which is no status to filter by) and `link` (at the end of the meta line: a site's "Fetch log"). Equal values sort by title in either direction.
- **Invitations:** no "Copy link". The server keeps only an HMAC of an invitation's code, so the link exists once, in the reveal after creating it; a new invitation is the way to a new link. The role is the status pill, so "Admin" and "User" are its filter chips; Revoke… keeps its dialog. "Used by @user" is text: there is no page of one user to link to.
- **Published:** Copy link asks the server for the link as it copies (through `ClipboardItem` where the browser has it, so the click still counts), so the overview still never holds every code at once. Open note, Open public page, Compare with the copy and Unpublish… are in ⋯; the title is no longer the link to the note. The "n of m copies are older" line goes: the "Changed" chip says it.
- **Fetching:** the remove confirmation is the row's own (§10.2), with the stored key named where there is one. Focus goes back to the row's Edit… when its form closes, to "Add a site…" after a removal.
- **Users:** Deactivated is a neutral pill, so a deactivated user doesn't jump to the top as something to do. The storage limit is a small dialog under ⋯ whose choice applies at once, a size on Enter or leaving the field. "Make user" (a demotion) runs at once, as it did. Created goes; Last active stays as a column.

---

## 11. Settings restructure (first block)

**Rule of thumb:** every setting belongs to exactly one of three things: **a vault**, **this device**, or **the account**. A settings page that needs a vault picker belongs on the vault page.

### 11.1 Settings navigation

```
Appearance        theme only
Editor            new: "Changes made elsewhere" now; the editor's settings with 1.0.0
Vaults            opens the Vaults view (§11.4), the same component as "Your vaults"
This device       renamed from "Offline"
Access
Skills
Calendar
External          tabs Semantic search · Web fetching (absorbs "Fetching")
Account           merges Security and Your data; tabs Sign-in · Keys · Privacy · Data
Admin             tabs Users · Invitations · Server
About             with "Install as an app"
```

### 11.2 Appearance

- **Mode** first: segmented `Follow system · Dark · Light` (icons monitor, moon, sun).
- **Follow system** shows two slots, **At night** and **By day**, each with its theme's name and a three-colour swatch; clicking a slot chooses which one the grid edits. The system switches between the two.
- **Dark** and **Light** show only the matching themes.
- Themes as **preview cards** in a four-column grid (sidebar strip, surface, two text lines, accent bar) instead of a radio list.
- A choice applies **at once**, and the Settings dialog itself re-themes live.
- The line under the title: "Applies at once. Kept on this device only."
- **Moved out:** "Changes made elsewhere" → Editor; "Downloads" → Account › Privacy; "Install as an app" → About.

**Decision (2026-12-04): themes stay per device** (§13.6). The theme is kept in the browser's `localStorage` today (`web/src/theme/apply.ts`), and a phone and a desktop often want different ones; the line under the title says so.

### 11.3 About › Install as an app

- Chrome and Edge (desktop and Android): a real **"Install Kumbu²"** button through `beforeinstallprompt`, hidden once installed (`display-mode: standalone`).
- Safari on iOS and iPadOS: only the iOS steps (Share → Add to Home Screen).
- Never all three platforms' instructions at once.

### Decisions in the build (PR 15a)

- **The night's theme is a dark one, the day's a light one, and Dark and Light use them.** The choice is kept as `{ mode, night, day }` (`kumbu.theme`); in Follow system the At night slot's grid shows the dark themes and By day's the light ones. So Dark is always the night's theme, and switching modes never shows a theme of the wrong kind.
- **A choice from before 0.9.0 is taken over as it was.** A scheme in `kumbu.scheme` becomes Dark or Light with that scheme in its slot, the other slot at its default; nothing stored still follows the system with Kumbu and Catppuccin Latte. The old key goes on the first start, so nobody's theme changes with the update.
- **The palette's colour schemes fix the mode.** Choosing one there sets Dark or Light with it, as a choice there beat the system before; while following the system, a dark theme chosen by day would otherwise change nothing on screen.
- **Two columns on a phone, four from `sm` up.** Four cards in a phone's width leave a name such as "Catppuccin Mocha" no room.
- **Chosen is a ring on the raised ground**, hover a background (§0.4, §0.9); the cards and slots are radios, named by the theme, so a screen reader reads "Nord, radio button, checked".
- **Chrome's own install banner is held back.** The app listens for `beforeinstallprompt` from the start (the browser offers it once, on load) and prevents its default, so About's button can ask later; the phone's own hint stays the one hint. After the question, the button goes: an offer is good for one, and the browser makes a new one if it may.
- **Until Chrome or Edge offers its prompt, the browser's own steps for this device**: Android's, or the desktop's (the address bar's icon). Chrome may hold its offer back for a while, and a button that never comes would leave nothing to do.
- **Safari on the Mac gets File › Add to Dock**, one step: it installs web apps since Safari 17, so "this browser can't" would be wrong there. Every other browser hears "This browser can't install Kumbu² as an app. Chrome and Edge can, and Safari on iPhone, iPad and the Mac."
- **Old links to `#install` go to About**: the phone's hint, the offline page's Safari note and the redirect of `/settings#install`.

### Decisions in the build (PR 15b)

- **The navigation is regrouped now; the pages keep their sections until their own pull requests.** Account's tabs hold Security's and Your data's sections as they are (Sign-in: Password, Sessions · Keys: Recovery key, Re-encrypt · Privacy: Discreet vaults, Downloads · Data: Your data, Delete account); the rows of §11.9 and the Vaults page's "Add example vault…" move come with step 19, External's tab contents with step 18, Admin's neutral tabs with step 20. A reviewable step moves things, the next one redraws them.
- **Each tab has its address**, as Access and Skills have: `/settings/account/{sign-in,keys,privacy,data}`, `/settings/external/{semantic-search,web-fetching}`, `/settings/editor`, `/settings/this-device`. An address without a tab goes to the first; so does one naming a tab the server doesn't offer.
- **The old addresses lead to the new places, query and anchor along**: `/settings/offline` → This device, `/settings/security` → Account › Sign-in (with `#discreet-vaults` → Privacy, as `/settings#discreet-vaults` too), `/settings/data` → Account › Data, `/settings/fetching` → External › Web fetching. They sit outside the settings window, as `/settings` does, so `/settings/offline` also leads to This device while offline, where the other pages wait for a connection.
- **The server's curl refusals keep linking `/settings/fetching?add=…` and `?confirm=…`**: the redirect carries the query, and agents and notes already hold such links; changing the server's sentences would gain nothing.
- **External shows only the tabs the server offers** (Semantic search where it offers a key of one's own, Web fetching where it fetches), and the entry goes where it offers neither. Until the server answers whether it offers a key, the page waits rather than choose a tab it may have to leave.
- **Account's and External's tabs are neutral** (§0.9), raised when selected, from one small `RouteTabs` component. Access's (open in its own pull request), Skills' and Admin's keep their own tablists until their steps, so this one touches none of them.
- **The palette follows**: rows for Editor, This device, each Account tab and each External tab. Security's and Your data's command keys stay, now for Sign-in and Data, so a pinned row keeps working.
- **"Semantic search" wherever the web app names the meaning-based search**: the search sheet's chip (Hybrid · Semantic · Exact · Text), its "Semantic search instead", the vault's dialog and the new-vault option, Share, the member panel, the shared-vault banner, Similar notes, the graph's similarity line, the semantic property lines and the offline notice. Hybrid and Text stay: the search sheet offers four modes, and the `Exact · Semantic` toggle of §0.10 is for a field where only those two meet. Not renamed: sentences the server writes (`search by meaning is off on this server`, the agents' manual), which would need the server and its tests, and a query that "ranks by meaning", which names the query's `meaning` key. The exact search was already Find throughout (Find in note, Find in this vault, Find and replace).

### 11.4 Vaults: one list, one page per vault

**"Your vaults" (main app) and Settings › Vaults become one view**: one component, two doors (P8). The per-row "Re-encrypt" and "Delete" buttons and the explanations at the top of today's Settings › Vaults go.

**List** (`ListView`, table variant, §10):
- Header: "Your vaults", "{total} used · {limit|no limit}", "New vault…" at normal width.
- Search bar.
- Columns: Vault (the open one marked "open now") · Notes · **Size** (per vault with history, trash and files, a bar relative to the largest vault) · On this device ("all" / "{n} of {m}" / "online only") · Shared ("{n} people" or empty).
- Sortable by Notes and Size; a click on a row opens the vault page.
- The storage explanation (vaults you share count against you, whoever writes in them; vaults shared with you count against their owner) moves into a tooltip on the total.

**Vault page**: a header with the vault's name, a summary and "Open vault"; tabs:

| Tab | Content |
|---|---|
| **Overview** | Notes · Size · On this device as stat tiles; short pointers to the other tabs |
| **Sharing** | The Share list (§6) for this vault, "Create invite link…" on top |
| **Agents** | Keys, apps and WebDAV shares with access to this vault (§8); "Give an agent access…" with this vault preselected |
| **Properties** | Moved from Settings › Vaults, without the vault dropdown. Table: Property (mono) · Found ("text ×5") · Notes · **Read as**, a select whose default shows the detection ("Auto · text"), then text, number, date, list, checkbox, object. "Don't fit" only when above 0. Search bar (§10). |
| **On this device** | Switch "Keep {vault} on this device" and "{n} of {m} notes are here so far" / "Opens only while you're online"; the same state as the vault menu's "Keep offline" |
| **Danger** | Two rows with a red border: "Re-encrypt {vault}" with its explanation and "Re-encrypt…" (red ghost); "Delete {vault}" with its explanation and the red "Delete vault…" (§5). The re-encrypt confirmation names the keys, apps and shares that lose access. |

### Decisions in the build (PR 16)

- **A row's click opens the vault page; its "Open" opens the vault.** The overview at `/` is where people go to open a vault, so opening stays one click; the page is one click too. `ListView`'s table variant gains `onOpen` for this: a click on the row or Enter on it, while a click on the row's own buttons keeps theirs. Opening a vault from Settings closes the window, as the switcher's choice does.
- **The vault page is `/settings/vaults/{vault}/{tab}`, in the Settings window**, from either door (P8): its tabs have addresses as Account's do, and from the app's overview the page opens as the window over it. An address of a vault she doesn't have, or no longer has (deleted, left, renamed, hidden again), goes back to the list, and the page's dialogs go with it.
- **Size comes from `GET /api/account/storage`, as `vaults` by vault id**, not from a field of `GET /api/vaults`. It is the storage quota's figure, counted at most every 30 seconds by reading every document of her vaults, while the vault list is asked for often (every five seconds while a vault is re-encrypted). Only her own vaults that the session shows are named: one shared with her counts against its owner and shows no size; a hidden discreet vault isn't named at all.
- **Vaults shared with her are rows of the same table, after her own**, the owner under the name ("from Alice"), instead of "Shared with me" groups: the table has no sections, and a vault is compared by the same columns whoever owns it. Their page has no Sharing tab, and its Danger is Leave vault….
- **After an offline start, the overview keeps its plain "On this device" list.** The copy knows neither counts, sizes nor members, so the columns would be empty.
- **"On this device" is the vault's place in the copy on this device**: All, "{n} of {m}" while its notes come, or Online only. The vault page's switch is the same choice as This device's list of vaults (one helper, `keepVault`), not the vault menu's Keep offline, which keeps the attachments of a vault already kept: "Keep {vault} on this device" and "{n} of {m} notes are here so far" describe the copy. This device's list stays until step 17 takes it.
- **Agents lists the keys, apps and WebDAV shares that open the vault now**, each with its kind and its right on this vault; they are managed under Access, as before. "Give an agent access…" leads to Access with the vault in the history entry's state, as Agent access… does (`agentAccess`, step 14's dialog); without that dialog it lands on Access › Apps.
- **Properties' "Read as" is a select whose change applies only after the confirmation in its row** (T2): a type changes what a vault's queries read, so what fits is said first. "Auto · {detection}" is offered only while no type is set: once `.obsidian/types.json` names one, there is no way back to Auto from here. Built-in lists stay "List, always"; the search filters by name; "Don't fit" is a column only where something doesn't.
- **The storage explanation is the total's tooltip and its description** (`title` and `aria-describedby`): a tooltip alone is neither read out nor reachable by touch.
- **No count in the header**: "Your vaults", the total and New vault…, as the spec lists them; New vault… opens the same dialog from both doors, and the new vault opens.
- **"Shared vaults" (her access events) stays under the list in Settings › Vaults** until step 17 moves it to Me › Access history, so nothing is missing between the two pull requests.
- **The table scrolls sideways on a narrow screen** rather than squeezing five columns into a phone's width.

### 11.5 This device (renamed from Offline)

Only what belongs to the device:
- "Keep my notes on this device" (the master switch) with its explanation
- Attachments: the space for opened attachments
- Storage: "{used} of about {quota} this browser allows" and the persistence line
- **Devices with a copy** as `ListView` rows: device name, "this device" / "last online …", ⋯ (Rename…, Remove offline copy…)
- Remove the copy from this device
- **Removed:** the per-vault checkbox list, which moves to each vault page's "On this device" tab. "All my vaults" becomes one switch for new vaults: "Keep new vaults on this device".

### 11.6 Access history (moved from Settings › Vaults › "Shared vaults")

- Account-wide: **Me › Access history**, role changes, removals, people leaving, accepted invitations, newest first; `ListView` with the vault as filter chips.
- The same list for one vault: the History hub's **Access** tab (§4).

### Decisions in the build (PR 17)

- **The access history holds the owner's side too, so `GET /api/vault-events` carries it.** "Shared vaults" listed only her events as a member, so the History hub's Access tab would have been empty for every vault of her own, while "people leaving" and "accepted invitations" are events only an owner sees. The endpoint now adds, for her own vaults the session shows, who accepted an invitation, who she confirmed, whose role she changed, who she removed and who left, in her words ("Bob left Gartenarbeit."), named by the vault's name; at most the newest 100 in all, as before. Not the invitations she made, withdrew or declined, nor those that expired: they gave nobody access, and stay in the vault's Activity, as do the vault's other events. A member's own events are as they were, the vault's own news while she is a member (a re-encryption, the embedding provider, a closing) included. No new route: the one list is the one feed, and the hub filters it to its vault in the browser.
- **The vault chips are a row of their own above the list, as Recent changes has them** ("All vaults", then each vault), not `ListView`'s tag chips: those read `#tag` and combine with OR, while a vault is one place to look at a time. They appear only with events of two vaults or more (§0.12). An event of a vault she no longer has gets no chip, as nothing names that vault; its row says "No longer shared with you".
- **Rows under the time headers of Recent changes** (Today, Yesterday, Last week, Last month, Older), the server's sentence as the title, the vault and the time as the meta line, an icon per kind of event (§0.7). In the hub's tab the vault goes from the meta: the window names it.
- **Access sits after Trash, before the divider**, at `/history/{vault}/access`; Me › Access history is the Me window's last tab, at `/me/access-history`, and a row of the palette under Me, as its other tabs are.
- **"Keep new vaults on this device" leaves every vault there is as it was.** "All my vaults" kept every vault, so ticking it kept them all and unticking one vault turned it off. The device's choice keeps its flag (`all`) for the switch and gains `except`, the vaults turned off one by one on their pages while it is on; turning the switch on or off names the vaults there are as kept or left out, so only the vaults to come change. A choice from before reads as it did: no `except`, nothing left out. The change is in the Eidolon core's store, which the Obsidian plugin doesn't vendor.
- **The switch sits under "Keep my notes on this device"**, with a pointer to the vault pages under Vaults, where each vault is chosen; it waits for the vault list (which it names) and, as the budget, for a connection.
- **Kept offline stays.** The folders kept whole are this device's choice, and this page is the only place that lists them all to undo one.
- **Devices are rows; their ⋯ holds Rename… for each, Remove offline copy… for another device only.** This browser's own copy goes with "Remove the copy from this device", which counts what it hasn't uploaded. The search shows from eight devices on, as Share's name filter does (§6): a list of devices is short. The banner after a password change shows the same rows.

### 11.7 Calendar

- **Autosave**, no Save button; a small "Saved" tick top right confirms.
- The time zone as a searchable **combobox**, with the hint "UTC±hh:mm · matches this device", or, where it differs, "This device is on {zone}" with "Use it".
- **The week as one strip:** seven tiles Mon–Sun in a row; a click cycles Workday → Lighter day → Day off. Tiles are drawn as the calendar shades them (plain, hatched, tinted), with a legend below; each is a button labelled "{Day}: {state}. Click to change."
- Presets as chips: Mon–Fri, Mon–Sat, Short Friday.
- All seven days visible without scrolling.

### 11.8 External (merges External and Fetching)

"Fetching" leaves the navigation; **External** gets two tabs (neutral selected state, P9): **Semantic search** · **Web fetching**.

**Semantic search** (was "Embeddings"):
- One paragraph: the built-in model or your own TensorX key.
- An info callout (blue, not a warning): "For those vaults, note text and searches go to TensorX, under your own contract with them."
- The key as a row: "TensorX key · saved · ends in …2sWQ", "Replace…", red ghost "Remove…" (confirm: "Vaults using TensorX fall back to the built-in model and are re-indexed.").
- **"Which model each vault uses"**: one row per vault with a pill *TensorX* / *Built-in*; read-only here, changed on the vault page or through the vault's "Semantic search…".

**Web fetching** (was Settings › Fetching):
- "Preview" as a small badge beside the title and a "Tell us what you use it for" link, no banner.
- Intro and the "Fetch log, all vaults" link; the caution callout "your notes included"; search bar; site rows per §10.5; "Add a site…" at normal width.
- **Add and Edit open a dialog**, no inline expansion:
  1. **Name** first, the row's title; empty, the host is the title.
  2. **Hosts** as tokens (Enter adds); hint "`*.example.com` covers its subdomains · `:8080` if not 443".
  3. **Limit to paths**, a collapsed disclosure, with the "host stays the boundary" sentence.
  4. **Key or token**: a select for how it is sent (Bearer token, Custom header, Query parameter, Basic auth), the masked key "••••1379" and "Replace…"; replaces the separate "Change how it's sent" button.
  5. **A warning callout** (yellow, not grey small print): "In this preview, whoever runs this server can read the key. Use one the site lets you limit and revoke. Kumbu² 1.0.0 changes this."
  6. **What an agent sends**: the resolved curl example, live as host and auth mode change.
  7. Cancel and Save at normal width, right-aligned.

### Decisions in the build (PR 18)

- **Calendar: a choice is saved as it is made, one write after the other.** A zone chosen from the list (a click, or ↑↓ and Enter), a tile, a preset chip and "Use it" each write at once; the writes run in order (one mutation scope), and while one is on its way the strip shows what it sends, so three quick presses on a tile land as three steps, not as three copies of the first. The "Saved" tick is the section's status, in the title's line, and goes with the next change.
- **The zone field is a combobox over the browser's list; Enter on what was typed sends it as it is.** A name the list doesn't hold still goes to the server, whose sentence says why it isn't a zone, as before; leaving the field saves only a name the list holds. Without the browser's list (`Intl.supportedValuesOf`), it is a plain field saved on Enter or on leaving it. Escape closes the list and leaves the Settings window open.
- **The hint is about the stored zone**: "UTC+09:00 · matches this device" where it is the browser's, else "UTC+09:00 · This device is on {zone}." with **Use it**. The offset is today's, so it moves with summer time, as the clock does. "Your calendar shows times in …" goes: the field and its hint say it.
- **Tiles are shaded as the calendar shades them, not hatched.** The calendar tints a lighter day lightly and a day off more (`dayShade`); a hatched tile would show a look the calendar never has. Each tile names its state for a screen reader ("Friday: Lighter day. Click to change.") and, from `sm` up, under the day; the legend says the shades in words.
- **The preset whose week is shown is pressed** (neutral, raised): Mon–Fri, Mon–Sat, Short Friday (Friday a lighter day). "Use my browser's weekend" stays, as a quiet link while a week is stored: without it, a chosen week could never go back to following the browser.
- **External › Semantic search: the key is a row; Replace… and Add a key… open one dialog, Remove… asks in another.** Without a key the row says "Not saved" and offers **Add a key…** (the page's one accent action); the first save still asks which vaults go along, a replacement doesn't. The removal's confirm button is "Remove key" in red (§0.6); its sentence adds that nothing more is sent to TensorX.
- **"Which model each vault uses" lists her own vaults only, once a key is saved or a vault still uses TensorX.** A shared vault's model is its owner's choice and goes under the owner's contract; a hidden discreet vault isn't named. Without a key every row would read "Built-in" (§0.13). A provider the admin configured is named by its label.
- **Web fetching keeps the heading "Fetching from the web".** The tab is Web fetching; the server's sentences (curl's refusals, its help, `sh` and the fetch log's pointers) send people to "Settings → Fetching from the web", and they still find it under that name (PR 15b kept those sentences for the same reason).
- **How a key is sent: Bearer token, Custom header or Basic auth; no query parameter.** The server sends headers only, and the fetch log keeps each fetch's host and path; a key in the query would need a change to the fetcher and the log's redaction for a case no one has asked for. Custom header is the header list as before (up to eight, name, prefix, value), so a site with several headers or another prefix opens there. Basic auth takes a user name and password and sends `Authorization: Basic` with their UTF-8 in Base64. Choosing another way drops a saved key of the old way, since its value means nothing the new way; Custom header takes the headers as they are.
- **A saved value's button is "Replace", without an ellipsis** (§0.3): it opens the field in the same dialog, no dialog follows. The masked value reads "••••1379" in the dialog, "…1379" in the row's badge, as before.
- **Hosts are tokens; Enter adds, and so do a paste of several and leaving the field.** A host still in the field when Save is pressed goes along, so nothing typed is lost. The server stays the judge of what a host is; its refusal lands on the field, as before. "Limit to paths" is a `details`, open where the site has paths, and opened by a refusal of one.
- **Name, not Label**: the field the server keeps as `label`, now the row's title. Without one, the hosts are the title, in mono; with one, the hosts lead the meta line and the search finds them too.

### 11.9 Account (merges Security and Your data)

Tabs (neutral selected state), named by purpose: **Sign-in · Keys · Privacy · Data**. **Every action is a row** (icon, title, one line of status or explanation, button). **No password field sits open on the page**: the dialog of the action that needs it asks for it.

| Tab | Rows |
|---|---|
| **Sign-in** | Password: "Last changed {date}" and "Change password…" · Passkeys, muted, pill "Later" · **Sessions** as a `ListView` (device, "active now" / "last active …", pill "This device", "Sign out" per row) and "Sign out all others…" |
| **Keys** | Recovery key: "Made {date}. A new one replaces it at once." and "Make a new one…" · Re-encrypt all my vaults, a red outline row with "Re-encrypt…" (red ghost) and "One vault only: its page › Danger." |
| **Privacy** | Discreet vaults: pill "PIN set" / "No PIN" and "Set PIN…" / "Change PIN…" · "Ask for my password before downloading several files" as a switch (from Appearance) |
| **Data** | Export my vaults… · Import vaults… · Delete account (for the primary admin disabled: "Hand over the role in Admin first.") |

"Add example vault…" moves to **Vaults › New vault…** as the option "Start from the example: Campy Data Science".

**The change-password dialog asks "Why?" first:**
- **Routine change** (the default): "Revoke all API keys and WebDAV shares, disconnect apps" and "Re-encrypt all my vaults" **unchecked**; the primary button "Change password" (accent).
- **I think it leaked**: both **checked**; the primary button turns red: "Change password and cut off access".
- The checkboxes stay editable after the choice.
- One sentence on the consequences: every session ends; offline copies on other devices open with the old password until they sign in again, then can be removed.
- Today "revoke all keys" is checked by default, which disconnects every agent on a routine change.

### Decisions in the build (PR 19)

- **The tabs and their addresses stay** (`/settings/account/{sign-in,keys,privacy,data}`, the shared `RouteTabs`); each tab is now a column of rows from one small `Row` (icon, title, one line, the button), and every password field moved into the dialog of the action that asks for it.
- **The sessions need the server, so it gained three reads and one action** (ADR 0074). A session's slot keeps a name worked out from the sign-in's User-Agent ("Firefox on Linux", the rules of the offline copy's device name), never the header itself; `GET /api/sessions` lists her live sessions, `POST /api/sessions/{id}/end` signs out one other. "Last changed {date}" and "Made {date}" come from `GET /api/account/credentials`, the dates of her password and recovery key slots; a re-encryption keeps the password's date, as the password stays the same. Sessions from before have no name and read "A browser".
- **"Active now" is a use within the last five minutes.** The server keeps a session's last use to the minute, and "last active 2 minutes ago" for the tab one is looking at would read as wrong.
- **This device's row has no "Sign out".** Signing out here asks about the offline copy on this device (the account menu's Sign out); a second door without that question would leave a copy behind unasked. The row shows the pill "This device" instead, a badge, not a status chip: there is never more than one to filter by.
- **"Sign out" on another session asks nothing** (§0.5): nothing is lost, its offline copy stays. **"Sign out all others…" asks once**, names how many ("Sign out 2 sessions", §0.6) and shows only while there is another session.
- **The change-password dialog's button follows the boxes, not the answer to "Why?".** "Change password and cut off access" in red whenever revoking or re-encrypting is ticked, as that is what it then does; the plain accent "Change password" only when neither is. The choice sets the boxes; they stay editable.
- **"Re-encrypt all my vaults" in the dialog runs first, then the password changes.** The change ends this session, which a re-encryption after it would need; so the vaults are re-encrypted under the current password, the new recovery key is shown in the dialog, and Continue changes the password. A refusal of the new password after that keeps the re-encryption done and doesn't run it again; the dialog checks the length (12) first, so the common case can't strand it. No new server route: the two steps are the two that exist.
- **Discreet vaults has no "PIN set" / "No PIN" pill.** The discreet vaults design (§3.1, "soft plausible deniability") keeps the section the same for everyone, so that it tells nobody whether a PIN or discreet vaults exist; a pill would say exactly that. The row reads "Set or change PIN…" for everyone, and the switches per vault show only while they are revealed, as before.
- **The primary admin's Delete account… is disabled with "the server always needs one"**, not "Hand over the role in Admin first": there is no way to hand the role over (the server refuses to make anyone primary admin), and a sentence pointing to one would send her looking.
- **Passkeys is a muted row with "Later"**, no button and the one line of what it will do.
- **"Start from the example: Campy Data Science" is a link under New vault…'s buttons** and opens the import of the ZIP the app ships, its preview first, as "Add example vault…" did. It is a vault made from a ZIP, not a name to type, so it doesn't share the name field; and the dialog is the one behind every door to New vault…, so each offers it. It is loaded only when chosen, so the import stays out of the shell's bundle.
- **The re-encrypt row's "its page" links to Settings › Vaults**, where every vault's page is one click away; the row can't know which vault is meant.

### 11.10 Admin

The Users table and the Invitations list are §10.5. Besides:

- Tabs **Users · Invitations · Server**, neutral selected state; coral stays only as the "Admin" navigation's identity.
- **Server tab:** **Server health**, one row per check, a green tick or a yellow warning with "How to fix" (today `Kumbu:Deletions:Path`, moved here from above the user list); **Configuration from `.env`**, read-only with its source ("Default storage limit: {value} · set in .env (`{VAR}`)"), editable with the SaaS work without a new layout.
- **Growth rule:** past five tabs (SaaS: plans, billing, …) Admin becomes an area of its own with a side navigation, like the vault page, never a tab bar of eight.

### Decisions in the build (PR 20)

- **The tabs are the shared `RouteTabs`**, neutral when selected, at `/settings/admin/{users,invitations,server}`; `/settings/admin`, `/admin` and `/admin/{tab}` lead there as before, and an address naming no tab of Admin's goes to Users. The palette gains a row for Server; the rows for Users and Invitations keep their keys.
- **The Server tab reads one new endpoint, `GET /api/admin/server`** (admins only): `deletionsListed`, `defaultQuota` in bytes (null: no limit) and `privacyContact` (null: not set). The web app can't know the default storage limit otherwise: a user's `limitBytes` is the default's only while no override is set, and a server whose users all have one would show nothing. The health comes along, so the tab asks once; `GET /api/admin/deletions` keeps its `configured`, as clients may read it.
- **The configuration lists what the other tabs act on, nothing secret**: the default storage limit (Users' "The server's default") and the privacy contact (the signature of the reply to a privacy request, which is a placeholder without it). Each row names its variable in `.env`, as Compose takes it; a key, token or password is never sent, not even as "set".
- **"set in .env ({VAR})" names where to change it, whether it is set or not.** The server can't tell a value from `.env` from its default, and needn't: an unset value reads as what it means ("No limit", "Not set: the reply to a privacy request ends in a placeholder").
- **Health has one check today**, the list of deleted users, with "How to fix" leading to the README's Privacy requests; its sentence names `Kumbu:Deletions:Path`, since Compose sets it itself and there is no `.env` variable for it. A passing check says what it guards, so a green tick is not an empty row. The restore warning with "Delete again…" stays on Users: it is about users, and acts on them.

### 11.11 Skills

Tabs Installed · Try · Shared · Marketplaces. **Shared and Marketplaces only move to `ListView`/`ListRow` (§10).**

**Installed:**
- The access warning becomes actionable: "{connection} can't see your skills: it has no access to the vault Skills." with the primary **"Give it read access…"** (the access dialog of §8 with that connection and the Skills vault preselected at Read); one callout per connection, or one naming them all.
- Search bar; "checked {time} ago" and "Check for updates" (ghost, normal width).
- Grouped: **System** ("built into Kumbu²") · **From your vaults** ("SKILL.md files in your notes").
- Rows: the skill's name (mono), the **first sentence** of its description as meta, badge System / Vault, chevron; a click expands in place: full description, "View SKILL.md", "Copy to…", "Download .zip", origin ("From /SWE/_skills").

**Try:**
- Intro: "Type a request the way you'd ask an agent. See which skill it would pick, and why."
- The request field and a **"Test as"** select of real connections ("Any agent with all my vaults", "claude code (API key)", "Claude Staging 2 (app)") instead of "As seen by: All my vaults".
- **Example chips** below the field ("answer my open questions", "make notes of this PDF", "plot my runs per month", "save this screenshot in my notes").
- Results live while typing: the top three ranked, the winner highlighted, each with a score bar and "matched: {terms}".
- A connection that sees no skills: the same actionable warning as on Installed.
- No match: "No skill fits this request. The agent would work without one."

### Decisions in the build (PR 21)

The server's API is unchanged.

- **The tabs are the shared `RouteTabs`**, neutral when selected (§0.9), at the same addresses (`/settings/skills/{installed,try,shared,marketplaces}`); Shared and Marketplaces still show only where the server offers them.
- **Installed and Try keep a layout of their own; Shared and Marketplaces are on `ListView`.** Installed's rows open in place, which `ListRow` doesn't offer; Installed takes the list's search ranking (`searchItems`) and its pills instead, so `ListView` stays as it is while another pull request changes it.
- **"Give it read access…" is a connection's Change rights dialog** (§8's matrix), with Skills at Read and its other rights as they are; the app reconnects after, as with any change of rights. The server names the keys and connections without Skills by name, so the callout takes the live connection of that name without the vault. **A key gets no such button:** its vaults are set when it is made and the server has no way to change them, a change of the security model that doesn't belong in a screen's redesign; its callout says so and leads to Access › API keys. One callout per key or connection, so each has its own action.
- **The badge names the vault, not "Vault".** Under "From your vaults" every badge would read "Vault" and say nothing (§0.13); the vault's name tells two skills of one name apart while their rows are closed. A system skill's reads "System".
- **A copy's state is a pill on the closed row** ("Update available", "Source gone", "Origin edited", "{n} warnings"); what to do about it is inside: Review, the warnings, the sentences of an edited origin and of publishing switched off. Move to… and Share sit inside with Copy to… and Download .zip.
- **"View SKILL.md" opens the note** in the app; a system skill is no note, so it has none, and its origin reads "Built into Kumbu²".
- **"checked {time} ago" counts from this visit's check.** The server keeps no time of the last check, and the tab checks on opening, as before; the time moves on while the tab stays open.
- **"Test as" lists the agent keys "(API key)" and the connections "(app)" that still open something.** A device key, a revoked or an expired one would only get the server's refusal.
- **The score bar is relative to the winner.** The server's score is a rank fusion with no fixed scale, so the bar shows how near each comes to the first; the number is in its tooltip. The winner has the raised ground and a "Would pick" pill.
- **"matched: {terms}" is worked out in the browser**, as the server's word ranking reads a skill's name and description (letters and digits, its stop words left out). A skill found by its SKILL.md or by meaning reads "matched by its SKILL.md or by meaning": the server would need to return its reasons otherwise.
- **Shared:** the title is the skill's folder name, the meta its path and when it was shared; a changed one is on top with the "Changed" pill and "Update copy", the name Published uses (§10.5). **Withdraw link** is the row's remove icon, confirmed in the row with its consequence (§10.2), in place of the dialog.
- **Marketplaces:** Browse (Close while open) is the row's ghost action; Remove is confirmed in the row: "It goes from your list. The skills you installed from it stay." What the browsed marketplace offers follows the list under its name: a row holds one line, and a listing with its Install… buttons doesn't fit in one.

### 11.12 Me › What's on · Callouts

The bug of What's on showing an entry's title one character per line is fixed on its own, with a regression test; the move to `ListView` keeps that test.

**Me navigation:** What's on · Published · Callouts · Access history (§11.6). Callouts shows a count of what needs the user ("5") and new discoveries ("· ✦2").

**What's on, an agenda:**
- Header: "What's on", the date, "Open calendar".
- `ListView` with search and automatic tag chips (replaces the lone `#tag` field).
- Grouped by day: *Overdue* (only if any, red header) · *Today* · *Tomorrow* (with "day off" and the like from the week, §11.7) · *Later this week*.
- Row: time column (mono; "all day", or weekday and time for later days), a coloured bar per vault, title, meta "vault / path · #tags", pill "task" for tasks.

**Callouts, an inbox:**
- `ListView`: search; **the type chips are its tags** (Sync conflict, Question, Warning, Answer, Discovery), each with a colour dot and count, neutral until selected, hidden at 0.
- **"Open only"** (default on) replaces "Not answered / Answered / Both", which only ever applied to questions.
- Sections, in this order (P11):
  1. **Needs you**: sync conflicts and open questions. A conflict row: red icon, "{note} · {vault} · conflict copy {date}", **"Open both"** and **"Ask an agent…"**; Kumbu² never resolves a conflict itself, and the row goes when the conflict copy does. A question row: pill "open", **"Ask an agent…"** (the `answer-questions` skill).
  2. **✦ Discovered for you**: the `[!inferred]` callouts `synthesize-knowledge` writes, subtitle "connections your notes imply but never state". Violet sparkle icon; **the title is the hypothesis's heading**, not the callout's first sentence; meta "{A} ↔ {C} · {n} bridges · in {report note} · {link state}" ("{n} links added" / "links proposed" / nothing); the report's weakest hypothesis with a muted "weak" pill; "new" until opened; **"Open"** opens the report at that callout. The type is labelled **Discovery** (the callout keyword stays `inferred`).
  3. **For reference**: answers and other callouts, "Open".
- Empty: "Nothing waiting for you."
- **Discoveries show beyond Callouts:** the palette's top level (§9) shows "✦ {n} new discoveries" when there are any; a report's review task already appears in What's on by its date.

### Decisions in the build (PR 22)

- **What's on's answer names the person's today and each entry's tags.** The days are grouped by her day in her zone, as the server reckons the states, not by the browser's clock; the chips need the tags. A flag is left out of them: it is a mark, not a topic, and the flag swatches filter by it elsewhere.
- **The tag field and `?tag=` leave What's on**, and with them the tag a note's way back took along while discreet vaults were shown. Chips choose several tags at once (OR), as every `ListView`; they live on the page only, so no tag reaches the address. The server's `tag` parameter stays for agents (`calendar notifications --tag`).
- **Beyond this week's Sunday is "Later"**: "Later this week" would say something untrue of next Tuesday. The time column: the clock or "all day" today and tomorrow (one that began on an earlier day is all day), the weekday before it later this week ("Sat 09:30"), the day too later still ("Fri 20 14:00"), and an overdue entry's due day.
- **The state stays under the title** ("overdue · 3 weeks" in the warning colour, "ongoing · until Fri", "today · 14:00"), where it says more than its section; the Overdue header is in red. ✓ and Later stay on the row wherever she may write.
- **A vault's bar takes its colour from its name**, one of four flag colours, red left out (it says overdue); the same on every device. Never colour alone: the vault is named in the meta.
- **"Open calendar"** opens the calendar of the vault the person is in, else her first vault: there is no calendar across vaults.
- **`ListView` gains four things the two lists need:** `lead` (before the icon: the box, the time column, the bar), `href` (the title as a link that wraps by words: the fix of #495, a title one character a line, carried into the building block, its regression test kept), `groupHeading` (a section's header as more than its name) and `tagLabel` (a chip's label in place of `#tag`).
- **Callouts asks once for every type**: the type chips are the list's tags, filtered on the page. **Open only** is the server's `open`, off its `all`: only a question has a state. A choice kept by the earlier filters (types and a status) starts afresh with Open only on. Answered questions, shown with it off, are for reference. "{n} more not shown." replaces "Choose fewer types", as types are no longer asked for.
- **A sync conflict is known by the plugin's own marks**: a `[!warning] Kumbu² conflict` callout in a note named `<name> (conflict <device> <date> <time>).md` (sync design §7). **Open both** opens the original on the left and the copy on the right, the split view.
- **"Ask an agent…" gives the request to copy**: Kumbu² has no agent of its own. A small dialog shows it in words ("Answer the open question in /Work/Plan.md at line 12 with the answer-questions skill."; for a conflict, merge the copy into the note and delete the copy), and Copy puts it on the clipboard.
- **A discovery's title is its hypothesis's heading**: the callouts' answer names the heading each callout stands under. Its meta is "in {report} · {folder}" for now: "{A} ↔ {C}", the bridges, the link state and the "weak" pill need the report's structure read, which `synthesize-knowledge` doesn't yet write in a fixed form; they follow once it does.
- **"New" until opened, per device**: the device keeps which discoveries were opened as 32-bit hashes of the report's path and the hypothesis, the last 500, never a note's or vault's name, which a discreet vault's must not leave on the device.
- **The counts**: Me's "5 · ✦2" comes from the open callouts, the request the page makes with Open only on. The palette's "✦ {n} new discoveries" reads what Callouts or Me last read in the tab and doesn't ask itself: the answer reads every note, too much for every Ctrl+P.

---

## 12. Cross-cutting checklist

- [ ] Ellipsis: one character `…`, no preceding space, only where a dialog follows
- [ ] Destructive buttons and entries: the danger token; disabled state neutral grey
- [ ] Accent only for primary actions in all surfaces touched here
- [ ] Toast component with Undo (note and folder trash)
- [ ] Flag swatch row is one shared component (note menu, Recent changes, History › Changes)
- [ ] Access levels named Read / Write / Maintain everywhere

---

## 13. Open points, resolved from the code

1. **Shortcuts.** Menus show only keys Kumbu² binds. Ctrl+N is the browser's, Ctrl+H is replace and Ctrl+Shift+C inline code in Write mode, and Ctrl+Enter opens beside only in the command palette: those hints are left out. "Find in this vault…" shows the existing Ctrl+Shift+F. F2 (rename or move) and Del (move to trash) are bound on the focused tree row, the keys every file manager uses.
2. **Folder unpublishable** is inherited today: a mark covers every path below it (`covered` in `web/src/api/publications.ts`, the same rule on the server), notes added later included, and marks follow their folder when it moves. Nothing to change.
3. **The tree's count** is the folder's notes and attachments, recursively, without markers. The menu and the confirmation use the same count.
4. **Folder level in the palette**: optional, left out of 0.9.0.
5. Toolbar and editor: a separate review, not in 0.9.0.
6. **Theme storage**: per device, as today (`localStorage`, `web/src/theme/apply.ts`); see §11.2.

## Theme tokens

`danger` is each scheme's red (its `flag-red`), `danger-solid` (`#d13f3f`) with `on-danger` (white) the solid button: the review's `#dc4a4a` gives white text a contrast of 4.1:1, under the 4.5:1 that WCAG AA asks of normal text; `#d13f3f` gives 4.7:1. `raised` is the neutral selected state, the scheme's text mixed 10 % into its raised surface.

### Fixes after 0.9.0-pre.1

From the maintainer's hand test on staging.

- **Your week's tiles and legend take the calendar's shade alone.** They carried `bg-bg` beside the shade (`dayShade`), and with two background classes on one element the stylesheet's order decides: `bg-bg` comes after the arbitrary `color-mix` classes, so every tile and swatch showed the page's colour. A workday's tile keeps `bg-bg`; a lighter day or a day off has only the calendar's class, and a test holds each tile to one background class.
- **Tab goes down even where the highlighted row has no level.** A vault's level highlights its first row, Board, and the open note's row, the one ending in ›, sits below it: Tab did nothing until the arrows reached it, so the way down seemed to lead only through the top level. Tab now opens the highlighted row's level, else that of the first row in the list that has one, and stays where none has (the note's level). Enter still runs the highlighted row, so it keeps meaning one thing; Tab is the key that only ever goes down.
- **An Access row folds its mixed-vault warning behind a triangle.** The full sentence in the warning colour made rows several lines tall and squeezed their names. The row shows a warning triangle after its vaults (`TriangleAlert`, titled and named "Shared and private vaults mixed"); a click or Enter on it unfolds the sentence below and folds it again (`aria-expanded`). Folded, the sentence stays in the page, visually hidden and the triangle's description, so a screen reader reads it without unfolding. The new-key and change-rights dialogs keep it in full: there it is said while the choice is made. A refusal's link still lands on the row by its anchor.
- **External › Semantic search changes a vault's model in place.** Its list said which model each vault uses and sent her to the vault's ⋯ menu to change it; she looked for the change where she read it. Each of her own vaults' rows has **Change…**, opening the very dialog of the ⋯ menu's "Semantic search…" (`EmbeddingsDialog`, with what is sent, to whom, the re-embedding and the members told), and the "Change it in…" sentence goes. When the change is offered (`canChangeModel`: her own vault with search by meaning, an external provider set up), the model's word (`modelLabel`) and the dialog with its data (`VaultModelDialog`) live once, beside the dialog, for the ⋯ menu, this list and the vault page alike. The dialog's overlay is `fixed`, as the other dialogs', so it covers the Settings window too.
- **A vault's page has a Search tab** (`/settings/vaults/{vault}/search`), between Properties and On this device, for her own vaults only, as Sharing: a shared vault's model is its owner's to choose. It says which model the vault uses and changes it with **Change…**, the same `VaultModelDialog` as the ⋯ menu and External; where the server offers no external provider it says there is only the built-in one. The Overview's list gains "Search · Which model finds its notes by meaning." Why: one place per vault setting, the vault's page, with the ⋯ menu as its shortcut; the maintainer found the menu alone confusing. "Search", not "Semantic search": the tab row is full, and "On this device" already wraps at the window's width. The dialog shows no index state, so the tab doesn't either.
- **Skills › Marketplaces: the repository field takes the whole width, Add below it at its own width.** The field (`flex-1`, so a basis of 0) and Add (`primaryButtonClass`, which carries `w-full`) shared a row: the button claimed all of it and left the field a sliver. An old bug, not one of 0.9.0's. The maintainer's layout, field above button, also holds on a phone. Every other row of a field and a button uses `secondaryButtonClass`, which has no width of its own, so they keep theirs; jsdom measures nothing, so the test holds the classes that decide it, and there is no Playwright test of Marketplaces to measure in.
- **Settings › This device in tabs: Overview · Offline · Attachments · Devices · Danger**, the shared `RouteTabs` at `/settings/this-device/{overview,offline,attachments,devices,danger}`, the bare address (and `/settings/offline`) at Overview. One long page had become hard to find a setting in. **Overview** follows the vault page's: the browser's storage as tiles (Used, Allowed, and with a copy whether the browser keeps it when it clears space), then a line per other tab with its state (Offline on or off, the attachments' space and what is here, how many devices keep a copy, removing this one's). Storage sits there, not under Offline: it concerns the whole device, not one of the tabs, and one pattern serves both pages. **Offline** has the two switches, **Attachments** the explanation, the space and Kept offline, **Danger** the removal of this device's copy. **"Devices", not "Other devices"**, as the maintainer first called it: the list has this device's own row too. The page still needs no connection (PR 15b, decision 3): the tabs and their addresses render offline, and a test walks them with the app offline. Without a copy, Attachments and Danger say what they wait for rather than vanish, so the tab row stays the same. The links into the page land on a tab: the offline bar, its mark and the drawer's Settings while offline on Overview, the offline invitation's Set up and the vault page's "Turn it on in This device" on Offline. The palette gains a row per tab, as Account's; `settings.device` keeps its key for Overview, so a pinned row keeps working.
- **A page's Danger tab is in the danger colour**, selected or not, as the vault menu's Delete vault…: a `danger` flag on `RouteTabs`' tab, used by This device and the vault page.
