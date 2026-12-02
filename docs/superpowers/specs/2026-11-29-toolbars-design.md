# Tree toolbar and editor toolbar

- **Date:** 2026-11-29
- **Scope:** 0.8.0, items C2 (tree toolbar), C4 (callout completion) and C5 (formatting bar)
- **Source:** Chris's brief "Tree toolbar and editor toolbar", which replaces the earlier idea of quick picks with an LRU auto mode for C5. The brief is the UX review's outcome.

## 1. Principle

Group by domain, express frequency through position. No "More" or "Extras" bucket: where a row is narrow, groups fold into a trailing ⋯, as a responsive mechanism, not a category.

## 2. Markdown first

Every editor toolbar button writes plain Markdown, never HTML or styling only Kumbu² understands (ADR [0049](../../adr/0049-the-editor-toolbar-writes-only-markdown.md)). So there is no underline, text or background colour, alignment, font size, sub- or superscript, or format painter. Highlight `==…==` covers the background colour's use. H1 to H6 are one Heading ▾, not separate buttons. Table and formula editing come in 2.0.0 and have no button now.

## 3. Editor toolbar

From the desktop breakpoint (1024 px) on, a row above the text in Write mode. Groups, left to right, with thin dividers:

| Group | Buttons | Shortcut (Ctrl, ⌘ on a Mac) |
|---|---|---|
| History | Undo · Redo | Z · Shift+Z |
| Block type | Heading ▾: Paragraph, H1 … H6; its label is the line's level (`¶`, `H2`) | 0 … 6 |
| Inline | Bold · Italic · Strikethrough · Highlight · Inline code · Link | B · I · Shift+X · Shift+H · Shift+C · K |
| Blocks | Bullet list · Numbered list · Checklist · Quote · Callout ▾ | Shift+8 · Shift+7 · Shift+9 · Shift+. · Shift+L (opens the list) |
| Insert | Attachment · Code block · Add properties (only without frontmatter) | Shift+A · Alt+C · ; |
| Cleanup | Clear formatting | Shift+Space |
| right-aligned | Switch to Read · Focus mode | E · Shift+Enter |

Why these keys: Ctrl+E is Read and Write (as in Obsidian, Chris's ask on 2026-11-29), Ctrl+` opens the console (the main menu's restructure), so inline code takes Shift+C and the code block Alt+C (Notion's). Shortcuts are matched by the key's place (`code`), so they hold on every layout; they act only while the caret is in the note. Lists take Shift+7/8/9, beside the headings' digits, as Google Docs has them. Every tooltip names its shortcut.

Behaviour:

- **State-aware:** each button shows whether its format is on at the caret (`aria-pressed`), Heading ▾ the line's level, Callout ▾ the callout the caret is in.
- **Toggle, not insert:** on a format that is on, a button takes it off; the text round-trips byte for byte. A heading's own level makes it a paragraph again; a callout's own type takes the callout off, its title kept as a line.
- **No selection:** inline buttons wrap the word at the caret, or put empty markers with the caret between them; pressed again there, the empty pair goes.
- **Link** writes a wiki link `[[…]]`, the link completion's trigger; inside any link it leaves the text alone.
- **Clear formatting** takes off bold, italic, strikethrough, highlight, inline code and Markdown links from what the selection touches (the line at a bare caret). Wiki links stay: they are structure, not formatting.
- **Callout ▾** offers Obsidian's thirteen types (note, abstract, info, todo, tip, success, question, warning, failure, danger, bug, example, quote); `question` is the one the skill answer-questions reads. The list lives in `callouts.ts`, shared with the completion after `> [!`.
- **Attachment** picks files, uploads them beside the note by way of the upload sheet, and embeds those written (`![[name]]`, one per line) at the caret. Not offered without the right to upload, nor offline.
- **Focus mode** hides the tree, the side panel and the graph column without changing what each remembers; leaving Write mode ends it.
- **Add properties** (Chris, 2026-11-29) puts `---`, `tags: []`, `---` at the very top of a note that has no frontmatter, the caret in the list, and is gone once there is one. Its home is Write mode's Insert group: it writes source, as the other Insert buttons do, while Read mode's home for the same domain stays "Add property…" in the note's ⋯ menu (ADR 0048: one home per function, here one per mode). The stub is `tags` rather than `title`: Kumbu² gives `title` no meaning (a fair copy takes the first heading or the file name), so a `title` would only drift from the file name on a rename, while `tags` Kumbu² and Obsidian both read. Ctrl/⌘+; as Obsidian's "Add file property".
- **Responsive:** where the row is too narrow, Cleanup, Insert's Attachment, Code block and Add properties, Blocks, Insert's Table and Formula, and Inline fold into ⋯ in that order; History, Heading, Read and Focus stay. ⋯ is as wide as Cleanup, so the first fold that gains room takes Insert's first part along; once Table and Formula fold too, ⋯ shows all of Insert as one section. *Why Table and Formula stay longer* (2026-12-02, for 1.0.0): at 1400 px with the tree and the side panel open the row has 766 px for 785 px of groups, and with Insert folding whole the block editors, 0.8.0's headline, left the bar on a usual laptop (block editors hand test, 2026-11-30); Attachment, Code block and Add properties have their shortcuts, and an attachment comes in by drag and drop too.
- On a phone the bar below the text keeps its buttons above the keyboard, now as toggles too; on a desktop it keeps Insert template and Done.

## 4. Read and Write

- **Ctrl/⌘+E** toggles: in Read mode it starts Write with the caret at the first block in view, that block where it was on screen; in Write mode it is Read, as Done.
- **A double click** in Read mode starts Write at the text clicked (a word selected for copying is the cost; a drag still selects).
- **The place is kept by the text, not by pixels:** leaving Write, Read mode shows the block of the caret's source line at the height the caret was. Tables, formulas and diagrams render at other heights than their source, so a pixel offset would drift.

## 5. Tree toolbar

One row, structure first, then the vault's other tools (Chris, 2026-11-29: "Eine Zeile, Struktur vorne"): New note, New folder, Sort ▾, Reveal current note, Collapse all, then Find, Calendar, Board, Recent changes, Upload, and the vault's ⋯. The rarer tools fold into ⋯ where the row is narrow.

- **New note, New folder** go into the selected folder of this vault, else the open note's folder if it is in this vault, else the vault's top. The place the person is looking at is where a new thing belongs.
- **Sort ▾** offers six orders: name A to Z and Z to A, modified newest and oldest first, created newest and oldest first. A folder is as new as its newest change below it, and as old as its oldest file. The choice is kept on the device per vault (`kumbu.treeOrder.<vault>`, falling back to the earlier `kumbu.treeOrder`), since a journal vault and a reference vault want different orders. Created comes from the tree's new `createdAt`: a note's first version the history knows, an attachment's oldest kept version. Files without a time go last.
- **Reveal the open note** opens the folders down to it and puts the focus on its row; it is there only while the open note belongs to this vault.
- **Collapse all** closes every folder of every vault.
- **Narrow rows** cut Upload, Recent changes, Board, Calendar and Find first (in that order), then from the right; New note and ⋯ always stay. Moved tools become items at the top of ⋯, Sort ▾ as a section of its own. Calendar and Board are in the vault's menu already, so they aren't added twice.

## 6. Callout completion (C4)

After `> [!` the editor offers the callout types, as the `[[` popup does: Obsidian's types with their icons and aliases, a fuzzy search, the recently used on top. Its own pull request, after the editor toolbar's.

- **Where**: a `[!` right after the quote marks that open the line (`> [!`, `> > [!`, indented too), up to the caret; not in a fenced code block. The same place Obsidian reads a callout's type, so the list never opens where the text wouldn't become one.
- **Ranking**: by name or alias, ignoring case. A name that starts with what is typed comes first, then one that holds it, then one that holds its letters in order from its first (`qst` finds `question`). Among equals the recently used come first, then Obsidian's order. The first letter must match for the loosest kind, or two letters would list half the types.
- **Picking** (Enter, Tab or a tap) writes the type, not the alias typed, with `]` and a space, and leaves the caret at the title. On a type already closed, it replaces the type and keeps the bracket and the title.
- **Recently used**: the five types picked last, newest first, kept on the device (`kumbu.recentCallouts`). Escape closes the list for this `[!`.
- The type list and the icons are Callout ▾'s (`callouts.ts`, `calloutIcons.ts`), so the two never differ.
