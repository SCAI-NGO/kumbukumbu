# Workspace: side panel, link completion, split view, note templates

Status: approved by the maintainer on 2026-11-18, after a UX review (findings and decisions with their reasons in the maintainer's working notes, "Workspace 2026-11-18"). Target: 0.6.0, track A. Built in four pull requests, in this order, after the command palette (#237) and note actions (`2026-11-18-note-actions-design.md`) are merged: both change `MarkdownEditor.tsx`, `MobileShell.tsx` and `TopBar.tsx`.

## Why

People who work with many notes miss four things that keep them in Obsidian: backlinks and the outline as a fixed panel beside the note, completion of headings and blocks while typing links, two notes side by side, and note templates. The web app has the pieces (a `[[` completion by note name, "Linked from" at the note's bottom, an outline sheet) but not the workspace.

## Goals

1. **Side panel** on wide screens: Links and Outline beside the note.
2. **Link completion** for headings, block ids and Markdown links, beside the note names it already completes.
3. **Split view**: two panes, both editable, one at a time; the same note beside itself is its live preview ("Ghostwriter").
4. **Note templates**: insert a note from `Templates/` at the caret, with `{{date}}`, `{{time}}`, `{{title}}`.

## Non-goals

- Nothing changes on phones, tablets and windows narrower than 1280 px.
- No typing in two notes at once (see "One editor at a time").
- No server change: no new endpoint, no change to `sh` or the MCP tools. Templates are notes; agents read them with `cat`.
- Not in 0.6.0, moved to 0.7.0 (decided by the maintainer: 0.7.0 comes a week later and takes 0.6.0's rounding-off along): aliases in link completion (they need data the tree doesn't carry), New note from template.
- No new block ids written into another note from the completion list.
- No setting for the templates folder.
- No more than two panes; no tabs.

## Anti-goals

- **Opening a note in a pane the person didn't mean.** Hard (the maintainer: in Obsidian's side by side he keeps opening files in the wrong pane, and others he asked have the same problem).
- **Losing text when Write mode moves to the other pane.** Hard.
- **A discreet vault's note left on screen in the second pane** after the discreet vaults are hidden again. Hard (security).
- A preview that makes typing lag.
- "Linked from" shown twice on one screen.

## Widths

The side panel and the split view exist from **1280 px** of viewport width (`min-width: 80rem`, Tailwind's `xl`), a second hook beside `useDesktop` (`web/src/hooks/useDesktop.ts`). The docked tree stays at 1024 px. Decided by the maintainer: real working machines start at 1920 px; a 1280×800 screen falls below the line once the browser's frame is counted, and that is intended, side by side isn't sensibly possible there. Below 1280 px everything is as today: "Linked from" at the note's bottom, the outline as a sheet, one note. A URL with a second pane opened below 1280 px shows the pane that has the focus (the left one after a reload), and the split comes back when the window is wide again.

## 1. Side panel

- Docked on the right of the note (of both panes in the split view), collapsible; whether it is collapsed is remembered per device in `localStorage`, as the tree's state is (`web/src/hooks/useSidebarCollapsed.ts`). It holds no content. It starts expanded, so it is found.
- **Tabs:** **Links** ("Linked from" and unlinked mentions, `BacklinksList` as it is) and **Outline**. The last tab chosen is remembered per device. Leaves room for "Similar" (link prediction) and the local graph in 0.7.0 without another layout change.
- **One place:** where the panel is shown (expanded or collapsed), "Linked from" and the unlinked mentions leave the note's bottom (`NoteView.tsx:597`), and the top bar's Outline button (Read mode, `TopBar.tsx`) goes: the outline is the panel's tab. The dock's ⋯ menu never had "Outline".
- **It follows the focused pane** (see the split view).
- **The outline follows the text being written:** in Write mode it is built from the editor's text, unsaved included (`outline()` on the live text, deferred with `useDeferredValue`); in Read mode from the note as today. A click jumps: in Read mode as the sheet jumps today; in Write mode the caret goes to the start of the heading's line and the textarea scrolls it into view, the focus in the textarea. The heading the reader is in is marked (`aria-current="location"`): in Read mode the last heading above the top of the visible text, in Write mode the last heading at or above the caret's line.
- **Shortcut:** Ctrl+Shift+\ (Cmd+Shift+\ on a Mac) shows and hides it, the tree's Ctrl+\ mirrored; `code` too, as the tree's shortcut does. Not over a dialog. Hiding it while it holds the focus moves the focus to its toggle, as the tree does. The toggle sits at the top bar's right end, mirroring the tree's.
- Width: a fixed 300 px; resizable later if someone asks.

## 2. Link completion

Builds on `web/src/note/linkCompletion.ts` and `LinkCompletion.tsx`; the list, its keys and its place stay as they are.

- **Headings:** `[[Note#` lists the headings of the note the name leads to, in order, filtered by what is typed after `#`; `[[#` lists the open note's own headings from the live text. Inserted as `[[Note#Heading text]]`, the heading's text as shown (`headingText`, `outline.ts`: `## The **road**map` gives `[[Note#The roadmap]]`), with Markdown's backslash escapes taken out, the characters a link can't hold (`# | ^ [ ]` and `%%`) dropped and blanks collapsed (`headingLink`); the note view and embeds find a heading by such a link too, and by one holding the heading as written, after the exact and the case-blind match. Decided by Claude (2026-11-19), against the first idea of inserting the heading as written: the shown form, cleaned, because a link with Markdown marks inside it doesn't render in the web app (remark splits it), and the shown form resolves in the web app and, with track C's matching (#247), on the server. Rendering links with marks inside, as Obsidian users may write them, is a backlog item.
- **Blocks:** `[[Note#^` lists the block ids that note already has (`blocks.ts`), each with the start of its block's text, filtered by id and text. Only existing ids: no id is written into another note from the list (in a shared vault it may be someone else's note).
- **Which note the name leads to:** the server's rule as `linkTarget` already mirrors it (the note whose vault path ends with the link, ignoring case, archive left out). Several fit: as the server's resolver (`LinkResolver.cs`) takes it, for a link with a folder the one at that path below the open note's folder, then the one at that path from the vault's root; then the one in the open note's folder; else the first in text order (the server calls that case ambiguous and lets the reader choose; the list needs one note, and the first is the predictable one); none fits: no list. The note is read with the existing note read (`useNote`), so it is cached and reused; a cached note is not read again, as that would replace the text a view of it (the split view's other pane) shows; while it loads, the list says "Loading…".
- **Markdown links:** after `](` the same note list, inserting the vault path we write everywhere: `/Folder/Note.md`, spaces as `%20`. `](/Folder/Note.md#` lists that note's headings, inserted as `#Heading%20text`. Only for links whose `[text]` is on the caret's line. The list keeps `linkable`'s filter: a note with `# | [ ]` in its path isn't offered, though a Markdown link could encode it (rare, kept simple). `(#` and a relative `./x.md#` get no heading list. None in code: not in a fenced block or a code span; `d["a"](` outside code is offered, as CommonMark reads a link there.
- **Fences in list items and quotes:** a fence opened inside a list item or a block quote (`- ```…`, `> ```…`) isn't seen as one, so the list is offered there; `outline()` doesn't see it either. Accepted: rare in notes, and the two stay alike.
- **Embeds:** `![[` works as `[[` does, as today.
- **One ranking:** the palette's matcher (`web/src/palette/filter.ts`, every word, starts of words first) and `rankNotes` rank notes differently today. The builder makes both use one function for notes, the palette's behaviour unchanged (its tests stay green), so `plan` finds the same notes first in both. If that turns out larger than a small change, it moves to 0.7.0 and the spec's note says so. Decided by Claude: the link list puts the note whose name is the query (ignoring case and `.md`) first, and breaks ties by the note's own name before its folder, because it shows 8 rows, not the palette's 50, and the note named as typed must not fall off the list; a path typed as such (`projects/pl`, `/pro`) still finds its notes, after the rest.
- **IME:** keys stay the IME's while it composes, as today.

## 3. Split view

### The pane model

The editor store (`web/src/state/editor.ts`) gets two panes, `left` and `right`, each `{ path, mode }`, and `focused: "left" | "right"`; `right` is null without the split. **`currentPath` and `mode` stay and mean the focused pane's**, so the top bar, the dock, the palette's Note group, Shift+F10 and the side panel follow the focus without change. The builder audits every reader of `currentPath` and `mode` (about 14 and 10 files) and names in the plan which mean "the focused note" and which "the note being written".

**One editor at a time** (decided by the maintainer: "göttlich interaktiv", it gives the feeling of really switching; better than Obsidian and Ghostwriter offer, and the caret's place is never in doubt). At most one pane is in Write mode. Starting Write mode in one pane first ends it in the other with the same save as Done (`endWrite`); if that save fails, the switch doesn't happen and the failure shows where it shows today. So `beforeRead`, `unsaved` and `draft` stay single, and with `beforeRead` the note actions' save before a copy (`beforeRead({ reread: false })`, `web/src/shell/useNoteActions.tsx:111`): they belong to the one editor there is. Claude's reason: everything around saving stays as proven since 0.4.0, and the pane model shrinks to a path and a mode per pane.

Focusing a pane (a click on its note bar or its margins, Ctrl+Alt+← / →, Tab into it) doesn't end Write mode in the other: you can scroll and read on the right while the left still holds your caret and text. Only starting Write mode moves it.

### Turning it on and off

- **"Split view"** (lucide `Columns2`): a button in the note bar (`web/src/shell/NoteBar.tsx`) of the left pane, and a command in the palette. Decided by the maintainer, as Obsidian has a button for it.
- **Turning it on always starts the same way:** the left pane in Write mode, the right pane the same note's live preview. The focus stays in the left pane's editor. Where the note can't be written (a read-only share, a refused save), the left pane stays in Read mode and the right starts on the same note.
- **Then the right pane is chosen** (a click on its note bar or margins, or Ctrl+Alt+→) and a note picked in the tree opens there, in Read mode, as a note opens today; the left pane keeps Write mode and its caret. A click on the preview's *text* instead swaps the roles (see below), so the note bar is the way to choose the pane without writing in it; its focus mark says so at once.
- **Also, besides the button:** "Open beside" in a tree row's menu, Ctrl+Enter on a note row in the palette, Ctrl+Alt+click on a link (Obsidian's "open to the right"). These open the note in the right pane, starting the split if needed, and focus it. A plain Ctrl+click stays the browser's.
- **Turning it off:** the button again, or the ✕ in the right pane's note bar: the right pane closes. The left pane's ✕ (shown only in the split) closes the left; the right becomes the only pane. If the pane closed is in Write mode, it saves first as Done does. So does the right pane when it writes and the left closes: it takes the left's place, and its editor with it (decided by the builder: the editor is mounted where its pane is, and moving it unsaved would risk the text; saving as Done is the proven way).

- **Swap panes** (lucide `ArrowLeftRight`, added 2026-11-29 for 0.8.0, asked for by the maintainer as one button): in the left pane's note bar while the split is shown, beside Split view, as it acts on the split as a whole (ADR 0048: the split's own bar is its home). The two notes change places, each with its mode and how far down it was; the focus goes with the note it was on, and pressing the button doesn't move it. A writing pane saves first but stays in Write mode: its editor is its place's and mounts anew on the other side, as for the ✕ above; while that save fails, nothing swaps. The swap is a new history entry, so Back swaps back, as every other change of the panes is. No key of its own: Ctrl+Alt+← / → are the panes' focus, and a swap is rare enough for its button.

### Where a note opens

One rule (anti-goal 1): **the tree, the palette, search, Recent and What's on open in the focused pane; a link opens in the pane it was clicked in.** Back and forward follow the URL. Every opener goes through one function, `useOpenNote` (`web/src/shell/openInPane.ts`), and every link to a note through `useNoteHref`: the URL keeps the other pane, so no opener ends the split by the way. A pointer down in a pane focuses it, and so does the keyboard's focus moving into it (Tab to one of its links), so the pane a link is clicked or opened with Enter in is the focused one once it opens there.

A note opened in the pane that isn't focused (back or forward on the right pane's note, a note opened beside) joins Recent too, as one opened in the focused pane does (decided by the builder: it is what the person opened).

### Which pane is focused, shown plainly

- **The focused pane is marked by more than colour:** a 3 px accent line along its top, its note bar in full contrast; the other pane's note bar and title dimmed (`text-dim`). `aria-current="true"` and a label ("Left pane, focused") for screen readers.
- **The tree shows both:** the focused pane's note marked as the current note is today; the other pane's note with a quieter mark (an outline, no fill), labelled "Open in the other pane".
- **The dock sits under the focused pane only**, so its ⋯ is plainly that pane's.

### Write follows the click, and the caret starts where you click

Hard (the maintainer: people will use the split for copy and paste). In the split view, a **plain click** (pointer down and up without moving, no selection made) on the text of a pane that isn't writing starts Write mode in that pane, with the caret at the spot clicked. A **drag selects text** as Read mode does and switches nothing, so text can be copied from the other pane. So does a **double or triple click**, which selects a word or a paragraph (decided by Claude, to be confirmed by the maintainer): a plain click waits 200 ms for a second one (amended: 200 ms, decided by Chris in the hand tests of 2026-11-20, because 250 ms felt slow) before Write mode starts, and a press or a selection meanwhile calls it off. Why: double click to select a word is the most common copy gesture, and the split serves copy and paste. Why not the system's double-click time (often half a second): every click into the other pane would wait that long for Write mode, and a second click comes well within a quarter of a second for most people. Links, task boxes, images, embeds, buttons and the properties box keep their own click. The single pane and narrow screens keep today's Read mode, where a click starts nothing.

Mapping the click back to the source: the clicked block's source lines (`data-line` and `data-line-end`, on headings, paragraphs, list items, tasks, quotes, callouts, code blocks, tables, diagrams and lines of embeds, `MarkdownView.tsx`), and the clicked text node with its offset (`caretPositionFromPoint`, `caretRangeFromPoint` in Safari). The rendered text around the point (up to 16 characters before and after) is found in that block's source lines; the caret goes there. If it isn't found, or found more than once in the block, the nearest match to the proportional position is taken; inside a formula, a diagram or an embed, the caret goes to the start of the block's line. In `web/src/note/clickToSource.ts`.

The proportional fallback in detail (decided by the builder): every place in the block's lines is scored by how much of the text before and after the point the source matches there, reading outwards and skipping the markup the rendering leaves out where it doesn't match (`*`, `_`, `~`, `` ` ``, `=`, `[`, `]`, `|`, `>`, `#`, `\`); the highest score wins; among equal scores, the place right beside the clicked text (the text node's own side of the point: after it, or before it at the node's end), so a click at the start of `**strong**` puts the caret before `s`, outside the stars, where typing lands in the word and not in the markup; then the place nearest to the point's share of the block's rendered text, laid over the block's source. Why not an exact search for the text, shortened until found once: markup between the point and its context (`**bold** and bold`) makes a shorter context found once in the wrong place. The editor opens with the caret there and its line where the click was on screen, so the text doesn't jump under the pointer.

### The same note beside itself: live preview

The maintainer's rule: **the pane that isn't writing, on the same note as the writing one, shows that note's live preview.** No separate mode.

- It renders the editor's text, unsaved included, with `MarkdownView` (the editor publishes its text to the store as it changes; the preview takes it once the typing pauses, so typing never waits for the render; see below).
- **It is marked:** lucide `Glasses` (reading glasses) in its note bar, labelled "Live preview of <note>". Why not the eye: `Eye` already stands for discreet vaults, publishing and the password field.
- **It follows the caret:** the block at or above the caret's line is kept in view (by `data-line`); scrolling the preview by hand stops the following until the next keystroke.
- **Symmetric by the rule:** a click into the preview's text starts Write mode there (caret where clicked), and the other pane becomes the preview.
- **A link clicked in the preview** opens in the preview's pane (where a link opens): you write, follow a link, and see that note beside you. The preview ends there.
- It writes nothing of the note (decided by the builder): its task boxes don't tick, and focused, it has no Add property, Move to properties, Flag, calendar items, History or Publish; a tick, a property, a date, a flag or a restored version written from the preview would land under the editor's unsaved text, and the editor's next save would meet a conflict. They are done in the editor's pane beside it. Find, the copy items, Duplicate, Rename or move and Delete stay: Duplicate saves the editor's text first, Rename or move and Delete act on the note as they do from Write mode itself. The note's header lines (its date, its flag) end Write mode in the editor's pane before they write, as they do in that pane (`editorSettled`, `web/src/calendar/api.ts`). Why not let each write save the editor first and go on top: the write would end Write mode in the other pane, a change the click in the preview didn't ask for; leaving them out is the smaller rule. Links in text not yet saved show as text until the save they come with is read (the API resolves the links of what is saved).
- It shows the text once the typing pauses for a quarter of a second, rendered then in one go (decided by the builder; not through `useDeferredValue`, as first planned): a long note's render (2,000 lines take some 100–150 ms) can't be broken off midway, and a deferred one is started again by every key the editor renders, each new start holding up the next key. Read from the store outside of rendering, so a key renders nothing in the preview. At most the key right after a pause can wait for that one render; measured in `web/e2e/workspace/split.spec.ts`.
- It follows the caret only where the caret's block is out of view, and only as the text or the caret moves (decided by the builder): a scroll by hand stays as it is, without a timer, until the next keystroke.
- In Read mode in both panes on the same note: both show the note; nothing is special.

### The URL

`/notes/<vault>/<path>?beside=<vault path of the right pane>`, encoded as paths are. The left pane is the path, the right `beside`. Reload, back, forward and a shared link keep the split; which pane is focused is not in the URL (the left after a reload). Opening in the right pane pushes a history entry, as opening in the left does. A `beside` note that doesn't exist or can't be read shows in its pane as a missing note does today. Either pane may be in another vault; the active vault (the tree's) follows the focused pane.

Below 1280 px the pane that isn't focused is hidden, not unmounted, and the panes keep their place as the split starts and ends (decided by the builder: a writing pane's editor mounted afresh would lose its caret and what it holds unsaved; hidden, it keeps both until the window is wide again or its pane is focused).

### Each pane

Its own note bar (its note's title, rename, delete, split, ✕, the preview's mark; the title only in the split, where the top bar names the focused pane's note alone), its own properties box, banners (agent change, changed elsewhere, presence) and Read/Write; the top bar's Read/Write acts on the focused pane. The Write toolbar is the writing pane's. Find in note acts on the focused pane in Read mode.

### Discreet vaults

Hiding the discreet vaults again (`web/src/discreet/hideAgain.ts`) closes a pane whose note is in a discreet vault, both panes alike; if that pane was writing, its unsaved text goes the way `unsaved` goes today. Hard (anti-goal 3).

A discreet vault named in `?beside=` makes the address bar and history neutral (`/discreet`), as one in the left pane's address does (`discreetUrl`, `web/src/discreet/neutralWindow.ts`): the URL names no discreet vault in either pane.

## 4. Note templates

- **Where:** the notes in the folder `Templates` at the vault's root and below it, by convention, as `Board` makes a board (`src/Kumbu.Core/Board/BoardReader.cs`). No setting. Decided by the maintainer: one rule, visible in the tree, nothing to configure; an Obsidian user points Obsidian's template folder at `Templates` and both agree.
- **Insert at the caret:** "Insert template" (lucide `LayoutTemplate`) in Write mode's toolbar and as a command in the palette while a note is in Write mode. A list of the vault's templates by name (with their folder below `Templates/`), filtered as typed; Enter inserts. It replaces a selection, as typing would, in the note's line endings; the merged properties and the body go in as one edit, from the first changed byte to the caret, which is what makes them one undo step where the textarea's undo allows (`textEdit.ts`). After a frontmatter that ends the note without a line break, the body starts on a line of its own.
- **No templates yet:** the list says "No templates yet. Notes in a folder named Templates at the top of this vault show up here." with **New template**, which makes `/<vault>/Templates/Untitled.md` and opens it (invite and lead).
- **Properties are merged**, not pasted as a second `---` block (Obsidian merges too): the template's keys the note lacks are added; lists (`tags`, `aliases`, any list) are united, keeping the note's order and appending what's new; a scalar the note has stays. Through the frontmatter helpers (`web/src/note/frontmatterText.ts`). If the note's frontmatter can't be read (`frontmatterUnreadable`), only the body is inserted and a hint says "The template's properties weren't added: this note's properties can't be read." If the template's own frontmatter can't be read, only the body is inserted and the hint says "The template's properties weren't added: the template's properties can't be read." The merge is written only when the note's frontmatter reads back as intended (each of its properties as it was, or its list with the new items after its own; each added key with its value; no key twice, `"status"` and `status` being one key); otherwise only the body is inserted and the hint says "The template's properties weren't added: they couldn't be merged safely into this note's." Decided by Claude: inserting a template must never corrupt or silently change the note's existing frontmatter. A list the note writes inline keeps its items as written when the new ones need quotes and it moves below its key. A note without frontmatter gets the template's.
- **Placeholders,** resolved on insert, in the body and in property values: `{{title}}` (the note's name without `.md`), `{{date}}` (`YYYY-MM-DD`, the calendar's form), `{{time}}` (`HH:mm`), `{{date:FORMAT}}` and `{{time:FORMAT}}` with the Moment tokens `YYYY YY MM M DD D Do HH H mm ss ddd dddd MMM MMMM`, in English (`Do` the English ordinal, 1st, 2nd, 3rd, 11th, 21st), and `[…]` as literal text; an empty format is the default. The format is read into tokens as Moment reads it, and a token not in the list (`DDDD`, `Wo`, `A`) stays as written. Decided by Claude: Obsidian's common `dddd, MMMM Do YYYY` must not come out half-filled, and a token read as two shorter ones (`DDDD` as `DD` twice) would be wrong rather than unfilled. A filled property value keeps the template's wording only where it is what would be written anyway or a date, time or number (`created: {{date}}` stays a date for Obsidian); otherwise it is written as a quoted YAML text, so `title: '{{title}}'` with the title `Bob's plan` stays valid YAML. In the user's time zone (the calendar's zone, `web/src/calendar/preferences.ts`; the browser's if none is set). Anything else in `{{…}}` (and Templater's `<% %>`) stays as written.
- **The template file keeps its raw `{{…}}`,** which Obsidian reads as its own. Templates are ordinary notes: they show in the tree and search; a template with `when: {{date}}` is no date, so the calendar ignores it.

## Shortcuts

| Keys | What |
|---|---|
| Ctrl+Shift+\ | side panel shown or hidden |
| Ctrl+Alt+← / → | focus the left or right pane (Ctrl+Option on a Mac too, never Cmd) |
| Ctrl+Alt+click on a link | open it in the right pane (Cmd+Option+click on a Mac) |
| Ctrl+Enter on a palette note row | open it in the right pane |

Cmd for Ctrl on a Mac, except for Ctrl+Alt+← / →.

Decided by Claude (2026-11-19), to be confirmed by the maintainer: Ctrl+Alt on every platform, because Cmd+Option+←/→ switches tabs in browsers on macOS; Ctrl+Alt+←/→ may switch workspaces on some Linux desktops (GNOME), where the note bar click chooses the pane. With VoiceOver on, Ctrl+Option+←/→ are VoiceOver's own; there, as anywhere, moving the keyboard's focus into a pane (Tab) focuses it. Ctrl+Alt+click on a link stays, with Cmd+Option+click on a Mac: there Ctrl+click is the secondary click, and the click is the page's (its default prevented) either way.

Split view and Insert template have no key of their own (palette and their buttons). No Ctrl+Space for completion: it switches the input method under fcitx/ibus and on a Mac, the reason note actions didn't take it. None of these clash with the browser, Ctrl+S, Ctrl+\, Ctrl+P or Shift+F10.

## Pull requests

1. **Side panel** (Links, Outline) at 1280 px.
2. **Link completion:** headings, blocks, Markdown links, one ranking.
3. **Split view:** first the pane model in the store with its audit, test-first, no visible change; then the second pane, the focus marks, write follows the click, the live preview, the URL.
4. **Note templates.**

If the freeze (Saturday 2026-11-21, evening) comes first, what isn't merged moves to 0.7.0 from the end: templates first, then the split view.

## Tests

Vitest for the logic, Playwright (`web/e2e/`) for the flows.

- **Side panel:** shown from 1280 px, not below; "Linked from" not at the bottom where the panel is; the outline from unsaved text in Write mode; a click on a heading puts the caret on its line; the current heading marked; Ctrl+Shift+\ hides and shows it, the focus moved to the toggle when it held it; collapsed state and tab survive a reload.
- **Completion:** `linkQuery` cases for `[[Note#`, `[[#`, `[[Note#^`, `](`, `](/x.md#`; heading text cleaned; ambiguous names take the first; no list for an unknown note; Markdown paths with `%20`; one ranking for palette and list, the palette's tests unchanged.
- **Pane model:** `currentPath` and `mode` follow the focus; at most one pane in Write mode; starting Write in the other pane saves first, and a failed save keeps Write where it was with its text; closing a writing pane saves first.
- **Where things open (Playwright):** after focusing the right pane, a tree click opens there and the left is unchanged; a link opens in its own pane; the palette opens in the focused pane, Ctrl+Enter in the right.
- **Click to write (Playwright):** a click on a word in the reading pane starts Write mode there with the caret at that word (the selection's offset in the source checked); a drag selects and switches nothing; a link click follows the link.
- **Live preview:** split view starts with Write left and the preview right, marked with the glasses; typing shows in the preview; a click into the preview swaps the roles, the caret where clicked; a link in the preview opens there.
- **URL:** `?beside=` restores both panes; below 1280 px only the focused pane shows.
- **Discreet:** hiding the discreet vaults closes a pane showing one of their notes.
- **Templates:** placeholders with formats and the time zone; unknown placeholders kept; properties merged (missing keys added, lists united, scalars kept); unreadable frontmatter inserts only the body with the hint; empty state with New template; the template file unchanged after inserting.

## Left to the builder

- The live text's way from the editor to the store (a field set on change, or a subscription), as long as the preview never slows typing.
- The proportional fallback of click-to-write in detail.
- How "Open beside" sits in the tree row's menu, beside its other items: first, from 1280 px on, a note's row only (it is how the note opens, as a tap is; the copies and moves come after).
- Deleting a note shown in a pane of the split view closes that pane, and the other stays as the only one, rather than the folder's next note opening in its place.
- Whether the side panel's tabs use the existing tab pattern of the windows (#232) or the Access screen's.
