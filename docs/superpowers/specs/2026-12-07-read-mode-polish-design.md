# Read mode polish: code, words, images, sections, other tools' blocks, properties

- **Date:** 2026-12-07
- **Items:** W2, W3, W5, W7, W12, W13, W15 of the 1.0.0 gap report (Run 1, workstream WS5)
- **ADRs:** [0115](../../adr/0115-an-image-embed-is-sized-as-obsidian-sizes-it.md), [0116](../../adr/0116-folded-sections-and-hidden-properties-are-kept-per-device.md), [0117](../../adr/0117-other-tools-blocks-are-shown-never-run.md)

Seven small things that make Read mode feel finished, most of them things a vault coming from Obsidian expects. Each is
small; together they touch `MarkdownView.tsx`, `NoteView.tsx` and the editor's frame.

## W2 Highlighted code blocks with Copy

**What.** A fenced block in Read mode is highlighted by the language its fence names, with the parsers the app already
has for the lightbox's text files (`attachments/textHighlight.ts`), plus a few common languages from the same
`@codemirror/legacy-modes` package: CSS, SQL, C, C++, C#, Java, Kotlin, Go, Rust, diff, Dockerfile, PowerShell. The
fence's name is matched case-insensitively with its usual aliases (`sh`, `bash`, `zsh`, `shell`, `console`; `js`,
`ts`, `jsx`, `tsx`; `yml`; `html`, `svg`; `ini`, `env`; `cs`, `c#`, `csharp`; …). Unknown or absent: plain text, as
today. Every code block, highlighted or not, gets a Copy button at its top right, quiet as a heading's buttons are
(hidden until hovered or focused, dimmed on a touch screen), with the check for a moment the read view actions use.

**Why this way.** The highlighter is loaded on demand (`import()`), the first time a note shows a fenced block in a
language it knows; the block shows as plain text until then, which takes a frame. Read mode's bundle stays as it is.
The tok-* classes are the ones Python blocks and the lightbox already colour, in both schemes.

**Not.** Python blocks of the note shown keep their own bar; Mermaid, base and chart blocks are not code to copy.
The published page (its own bundle, its own CSP) stays plain: a follow-up if wanted.

## W3 Word count, W12 word goals

**What.** At the end of a note in Read mode, before its backlinks, a quiet line: `1,234 words · 7,890 characters ·
6 min read`. Counted without the frontmatter, fenced and inline code, comments (`%%…%%`, `<!-- -->`), link targets and
Markdown's own marks. Words are counted with `Intl.Segmenter` (word granularity, word-like segments only), so Japanese
and other scripts without spaces count words, not runs. Characters are graphemes, spaces included, line breaks not.
Reading time is words / 230, rounded up, at least one minute. Numbers are formatted in the interface's language.

In Write mode, while text is selected, a small pill at the bottom right of the text says `42 words selected`; it is
gone with the selection, and never takes the pointer.

`word-goal: 2000` in a note's frontmatter (a positive whole number) turns the line into `1,234 of 2,000 words` with a
thin progress bar (a `<meter>`) and the rest as before; past the goal it says so in the accent colour. A value that
isn't a positive whole number is ignored.

**Why the footer and not "the note's Info".** The gap report names "the note's Info", which the app doesn't have;
the end of the note is where the eye goes after reading, and it costs no new place. The line is hidden in print.

## W5 Image size in embeds

**What.** `![[shot.png|300]]`, `![[shot.png|300x200]]` and `![alt|300](shot.png)` size the image as Obsidian does:
one number is the width (the height follows), two are width × height. The size is a maximum: the picture never grows
wider than the text, and keeps its proportions. The chip's label is the file's name, not the number.

A sized image is shown unfolded by default: the author asking for a size asks for the picture to be seen. The device's
fold choice still wins once made; print always shows it.

**Publish.** The published copy keeps the size: the server writes it into the copy's image alt as Obsidian writes it
(`![shot.png|300](f/0)`), and the published reader sizes the image by it. See ADR 0115.

## W7 Fold sections in Read mode

**What.** A caret to the left of each top-level heading of the note shown folds its section: everything after it up to
the next heading of the same or a higher level. The caret is quiet like the heading's buttons, and stays visible while
its section is folded. Folds nest: a folded section inside a folded one stays folded when the outer opens.

Folded content is hidden, not taken away: Python blocks inside still register for Run all, and print shows every
section (paper has no caret), as an embedded image unfolds for print.

The state is kept per device and note, by the heading's text (its nth occurrence where a text repeats), so it holds
when lines above it change. The side panel's outline marks folded headings with a closed caret, and a jump from the
outline to a heading inside a folded section unfolds the sections around it.

**Not.** Headings inside callouts, lists and embedded notes don't fold.

## W13 Show other tools' blocks kindly

**What.** A ` ```dataview `, ` ```dataviewjs ` or ` ```tasks ` block renders as a calm card: the tool's name
("Written for Obsidian's Dataview plugin", "… Tasks plugin"), one line saying Kumbu² doesn't run it, and its source in
a folded `<details>`. A Dataview `TABLE` or `LIST` query adds a pointer: Kumbu²'s queries list notes by their
properties too (a ` ```base ` block or a query note). Templater's `<% … %>` in the text shows as a small monospace
chip, titled as Templater's. A note named `*.excalidraw.md` gets a card above its text: drawn with Obsidian's
Excalidraw plugin, Kumbu² shows its text, not the drawing.

**Why.** These four plugins sit in most Obsidian vaults; an imported vault should never look broken. They are shown,
never run: see ADR 0117.

## W15 Hide properties in Read mode

**What.** A Properties toggle in the top bar in Read mode (wide windows) and in the note's menu and the palette
everywhere ("Hide properties" / "Show properties"), kept per device for all notes. Hidden, the properties box above
every note in Read mode is gone and the note starts with its text. A change by someone else to the properties still
shows the box, tinted, as today. Write mode and its preview are unaffected; print follows the screen.

**Why the top bar only on wide windows.** A phone's top bar already holds the title, the palette, the outline, the
graph and Read / Write; the note menu is one tap away there. Chris asked for a toggle button of its own (2026-12-07).

**State.** One flag in the browser's storage (`kumbu.propertiesHidden`), shared live by every place that shows or
toggles it, next to the existing `kumbu.propertiesOpen` fold for notes whose header already says it in words.

## Strings

Every new string is keyed in all 8 locales (en, de, fr, es, it, uk, bg, ja) under `note.words`, `note.code`,
`note.fold`, `note.otherTools` and `commands.note.hide-properties` / `show-properties`.

## Manual verification

1. A note with ```` ```ts ````, ```` ```bash ````, ```` ```yaml ```` and ```` ```csharp ```` blocks: each is coloured in
   light and dark; Copy puts the code on the clipboard and shows a check.
2. Read a long note: the footer gives words, characters and minutes; add `word-goal: 500` and see the bar.
3. In Write mode select a paragraph: the pill counts its words; clear the selection: it goes.
4. `![[shot.png|300]]` shows a 300-pixel-wide picture, unfolded; `![[shot.png|200x100]]` fits in 200×100; publish the
   note and see the same sizes on the published page.
5. Fold a section with its caret; reload: still folded. Print: every section is there. Open the side panel's outline:
   the heading shows folded; jump to a heading inside: it unfolds.
6. Import a note with a ```` ```dataview ```` TABLE block, a ```` ```tasks ```` block and `<% tp.date.now() %>`: cards
   and the chip, no raw code.
7. Hide properties from the top bar; open another note: still hidden; Write mode still shows the frontmatter.
