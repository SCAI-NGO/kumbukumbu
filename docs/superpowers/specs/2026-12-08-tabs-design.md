# Tabs for open notes (U7)

Date: 2026-12-08. Status: defaults approved by the maintainer on 2026-12-08 (Run 2, WS-C); the history question decided
by him the same day (§2, decision 4). Source: the gap report's U7, "tabs on the laptop", and the Run 2 workstream plan.

Obsidian, VS Code and every browser keep several documents open at once, one click apart. Kumbu² keeps one note, or two
in the split view, and every other note is a search or a tree away. Tabs give the laptop that row of open places.

## 1. UX review

Walked through the usual people: a diary writer at home, a person at work hopping between a project note, its meeting
notes and the board, an Obsidian user who brings their habits, and an agent power user checking what the agent changed
in three notes. Each finding comes with its recommendation; the maintainer's defaults are kept where the review did
not find a reason against them.

- **U1, what a tab is.** A tab could hold one note, or whatever the editor area shows. The worker opens the board, then
  a card's note, then splits it beside the meeting notes: all of that is "where I was". *Recommended:* a tab is a
  *place* of the editor area, as its address says it: a note, the split view of two notes, a vault's calendar or board,
  the vault list. The split view lives inside a tab, so nothing about it changes.
- **U2, when the row shows.** A row with a single tab is chrome that does nothing, and the diary writer never asked
  for tabs. *Recommended:* the row shows once a second tab is open, and goes again at one. Nothing changes for anyone
  who never opens a second tab; the way in is Ctrl+click, which every browser user knows, and Open in new tab in the
  tree's menu.
- **U3, a new tab in front or behind.** Browsers open a Ctrl+click behind; Obsidian opens it in front. In a notes app
  the click means "I want to read that now". *Recommended:* in front, next to the current tab.
- **U4, duplicates.** The worker clicks the project note's link from the meeting notes while it is open two tabs over.
  A second copy of one note in two tabs splits where she is in it, and in Write mode only one can write.
  *Recommended (default):* opening a note that is open in another tab switches to that tab, from a plain click too. A
  split tab counts for its notes only as a whole place, so a note beside another one can still open alone.
- **U5, history: decided by the maintainer.** The plan asked for a back and forward history per tab, with the browser's
  Back acting on the active tab. A web page has one history, and per-tab Back would need entries faked and skipped,
  which breaks Forward and can carry Back out of the app. *Decided (2026-12-08):* one history for the window, and the
  tabs follow it. A tab switch is a step; Back returns to where the step before happened, bringing its tab to the
  front. A step of a tab since closed opens in the active tab.
- **U6, what a tab keeps.** Each tab keeps its place, which pane is focused, its mode (Read or Write) and how far down
  its notes were. Leaving a writing tab saves its text first, as opening another note does; coming back opens it in
  Write mode again. *Why:* the agent power user switches between three notes to compare; landing at the top each time
  would make tabs useless for that.
- **U7, switching by keyboard.** Ctrl+Tab, Ctrl+W, Ctrl+T and Ctrl+PageDown are the browser's, and a page can't take
  them; Alt+1…9 switches browser tabs on Linux. *Default:* Alt+PageDown and Alt+PageUp, round the ends. In the palette:
  Next tab, Previous tab, Close tab, Close other tabs.
- **U8, closing.** The × of the active tab shows always, the others' on hover and focus, as browsers do; a middle-click
  on a tab closes it. Closing the active tab shows the one to its right, else the one to its left. *Why:* where the
  browser puts you, so nobody has to learn it.
- **U9, many tabs.** *Default:* no limit; the row scrolls sideways and keeps the active tab in view. Tabs from more than
  one vault show each vault's icon (or its initial) before the title, so that two `Meeting.md` can be told apart; the
  tab's title attribute names vault and folder.
- **U10, a note gone.** A tab whose note was deleted, here or elsewhere, closes with a toast that names it. *Why:* a tab
  that opens on "No such note" is a dead end. A note moved or renamed takes its tab along.
- **U11, the phone.** Below the laptop width (`lg`) there is no row: the phone keeps its back stack. The tabs stay
  remembered, and the row is back when the window widens.
- **U12, accessibility.** The row is a `nav` "Open tabs" of buttons, the active one `aria-current="page"`, each with its
  own close button labelled "Close <title>". *Why:* the ARIA tab pattern expects tab panels and no buttons inside a
  tab; these are places, as a breadcrumb's links are.

Left out, until someone asks: dragging tabs to reorder (no drag and drop in the app's core flows), pinned tabs, a "+"
for an empty tab (a tab is always somewhere), reopening a closed tab.

## 2. Decisions

1. **Laptop width only** (`lg` and up), as the plan says; the phone keeps its back stack.
2. **Opening a tab.** Ctrl/⌘+click or a middle-click on a note link, a tree row, a backlink, a search hit or any other
   note opener opens it in a new tab next to the current one, in front. Open in new tab is in the note's menu in the
   tree. A plain click replaces the current tab's place. Ctrl+Alt+click stays Open beside.
3. **Duplicates** switch to the tab that shows the note (U4).
4. **History** is the window's, and the tabs follow it (U5, the maintainer's choice). Each history entry knows the tab it
   happened in, by the router's entry key; Back to an entry of another open tab brings that tab to the front.
5. **What a tab keeps:** its address, focused pane, mode and scroll (U6). Only the active tab is mounted; the others are
   remembered places, so a hundred tabs cost a hundred small records, not a hundred editors.
6. **Persistence.** Kept on this device per user in local storage (`kumbu.tabs.<user>`), restored on reload. The
   address shown wins: it is the active tab's place. A discreet vault's tabs are never stored, and go when it is hidden
   again; a vault deleted or left takes its tabs along.
7. **Keys:** Alt+PageDown / Alt+PageUp, listed in the shortcuts window. Palette: Next tab, Previous tab, Close tab,
   Close other tabs; the tabs' notes are listed under Open notes.
8. **A deleted note** closes its tab with a toast (U10). The active tab's own note going keeps today's behaviour: the
   folder's next note opens in that tab.

## 3. How

- `web/src/tabs/model.ts`: the tabs as plain data and pure functions, which the tests drive: `follow` (a location came:
  which tab it belongs to), `open`, `activate`, `close`, `moved`, `forget`. A switch the user asks for is *pending* until
  its address arrives, so a navigation that the editor's guard holds or refuses (a save that failed) never leaves the
  row saying one place while the screen shows another.
- `web/src/tabs/store.ts`: the zustand store and its storage. The editor store's `moved`, `forgetNote`, `forgetVault`,
  `forgetShown` and `reset` tell it, so tabs follow what the panes follow.
- `web/src/tabs/useTabs.ts`: the shell's side: following the location, switching (the editor's store first, then the
  address, as `useOpenNote` does, so the Write-mode guard saves before leaving), the keys, and catching Ctrl/middle
  clicks on note openers in a capture listener. Openers that are buttons carry `data-opens-note`; links to `/notes/…`
  are recognised by their address.
- `web/src/tabs/TabRow.tsx`: the row, above the editor area beside the tree.
- Scroll is carried as the split view's swap carries it (`carriedScroll.ts`).

## Manual verification

On a laptop, Chrome and Firefox:

1. Ctrl+click a link in a note: a second tab opens beside the first, in front, and the row appears.
2. Middle-click a note in the tree, and a backlink in the side panel: each opens a tab.
3. Click a link to a note open in another tab: that tab comes to the front.
4. Write in tab 1, switch to tab 2 with Alt+PageDown, come back: the text was saved, Write mode and the place are back.
5. Scroll far down in a long note, switch away and back: it is where it was.
6. Back in the browser after a switch brings the previous tab to the front; Forward returns.
7. Close the active tab with ×: the right neighbour shows. Middle-click a tab: it closes.
8. Reload: the tabs are back, the address's tab active.
9. Rename a note open in a background tab: the tab's title follows. Delete it: the tab closes with a toast.
10. Open a discreet vault's note in a tab, hide the vault again: its tab is gone, and after a reload it was never stored.
11. Narrow the window below 1024 px: no row; widen it: the row is back.
12. Palette: Next tab, Previous tab, Close tab, Close other tabs.
