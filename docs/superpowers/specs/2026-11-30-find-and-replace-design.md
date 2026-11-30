# Find and replace

- **Date:** 2026-11-30
- **Decided by:** Chris (UX, 2026-11-30); the calls marked *builder's call* are Claude's, open to correction
- **Scope item:** C6 of 0.8.0
- **ADR:** [0057](../../adr/0057-the-agents-replace-is-the-web-apps-replace-across-notes.md)

## Intent

Kumbu² is where people write, and every writing tool finds and replaces. Today the web app has neither: the browser's
own find can't reach into Write mode's textarea in a useful way and can't replace at all, and renaming something across
a vault is only open to agents, through `replace`. This adds both, for one note and for a vault, with regular
expressions and their groups, and gives the agents the same powers, because it is one engine.

## Goals

- **Ctrl+F** (⌘F) in Write mode: find in the note, every match marked, stepping through them.
- **Ctrl+H** (⌥⌘F on a Mac, where ⌘H hides the app): the same, with replace and replace all.
- **Ctrl+Shift+F** (⌘⇧F): find across a vault or a folder, then replace there, previewed, with one checkbox per note.
- Case, whole word and regular expressions with capture groups (`$1`, `$<name>`) everywhere.
- The agents' `replace` and the web app's vault replace are one engine on the server (ADR 0057).
- Accessible: everything by keyboard, announced to screen readers (acceptance criterion).

## Non-goals

- Unticking single matches inside a note before applying (Chris: "wir sind nicht VS Code"). A note is all or nothing.
- Find in Read mode: the browser's own find searches the rendered text well, so Ctrl+F stays the browser's there.
- Replace across vaults in one step: the engine works within one vault, as `replace` does.
- Offline vault replace: it needs the server's batch and changeset. *Builder's call:* the vault find needs a
  connection too in 0.8.0; offline, the sheet's Exact mode still finds words in the copy.

## Anti-goals

- A replace that changes some notes and not others because one changed meanwhile: it stays all or nothing.
- A pattern that hangs the server (ReDoS): every match has a time limit, and the whole scan one too (below).
- What the preview shows differing from what is applied: the vault preview and the apply run the same server code.

## Approaches

1. **One server engine, structured, for both callers (chosen).** `Replacer` gains regular expressions and case; its
   preview becomes a structured result that the `replace` tool renders as text and a new REST endpoint returns as JSON.
   The in-note bar runs in the browser. One code path decides what changes in many notes; the agents get regex for free.
2. **The web app replaces note by note through `PUT /notes`.** No new server code, but not atomic (half a rename when
   one note conflicts), not one changeset, no link warnings, and a second engine to keep in step. Lost on all counts.
3. **The web app calls the MCP tool and parses its text.** One engine, but the text is written for models and would
   become an API by accident. Lost.

## Design

### The engine (`src/Kumbu.Core/Notes/Replacer.cs`)

- New options beside `word`: `regex` (default false) and `ignore_case` (default false, so agents keep today's
  behaviour). `word` with `regex` wraps the pattern in word boundaries as `rg -w` does. A word character is a letter, a
  decimal digit or `_` (`[\p{L}\p{Nd}_]`), on both sides and for the literal find alike (`char.IsLetterOrDigit`): so
  "Kumbu" as a whole word finds "Kumbu²" everywhere. *Why:* one rule, so the bar, Text mode and the agents agree.
- Regex: .NET `Regex` with `RegexOptions.Multiline | CultureInvariant` (`^`/`$` per line, `.` not across lines), a match
  timeout of 250 ms per note (*builder's call*); a timeout or an invalid pattern is a plain error naming the pattern.
- The whole scan (every note, and the link warnings) runs under the heavy calls' limit of 10 s (`HeavyCall`), and so
  does the apply's matching again; past it, a plain error, "narrow the path or simplify the pattern". *Why:* each note
  has its time limit, but a vault of many notes would add them up.
- Replacement with `regex`: `$1`…`$9`, `$<name>`, `$&` and `$$`, the JavaScript spelling, so the bar and the vault speak
  the same; the server translates `$<name>` to .NET's `${name}` and refuses `${…}`, `` $` ``, `$'`, `$_`, `$+` with a
  hint. Without `regex`, the replacement is literal (no `$` handling), as today.
- Content is matched with `\n` line endings, as today.
- The matches become spans (start, length, replacement), so excerpts, link warnings and the apply no longer assume
  one old text's length. Link warnings work for regex matches as they do for literal ones.
- The preview's result is a record: the notes with their matches (line, the line's text, start and end within it, the
  replacement), link warnings, names after the old text (literal only: a pattern names nothing), the plan token. The
  tool's text output stays as it is, rendered from that record. Of a long line a match keeps only a window, up to 80
  characters each side, "…" where it is cut. *Why:* a note of one long line with 1,000 matches would otherwise copy the
  line 1,000 times; the tool's excerpts (30 characters each side) read as before.
- The apply takes an optional list of note paths: those must be a subset of the plan's notes, and only those change. The
  token stays one-use. The agents' tool never passes the list; the web app passes the ticked notes.
- A find without a replacement (`new_text` absent) returns the matches and no plan, for the sheet's listing.

### REST (`src/Kumbu.Server/Api`)

- `POST /api/replace/preview` `{ path, find, replace?, regex, ignoreCase, word }` → the structured preview. Without
  `replace`, it only finds. Session only (*builder's call*: agents have the tool; keys don't need a second door).
- `POST /api/replace` `{ path, find, replace, regex, ignoreCase, word, plan, notes[] }` → `{ replaced, notes, versions }`
  or 409 with the notes that changed since the preview.
- At most 1,000 matches in one preview (*builder's call*); more is a 400 "narrow the path".
- `find` and `replace` are at most 1,000 characters each (400 beyond), and a match or replacement longer than 200
  characters shows its first and last 100 with "…" between. Both endpoints take a place of the heavy calls
  (`HeavyCallGate`; 503 when none comes). *Why:* each preview reads every note below the path and repeats the
  replacement per match, so one request must not be able to take the server's memory or threads.

### The find bar (Write mode)

```
┌──────────────────────────────────────────────────────────────┐
│ [find……………………]  3 of 12   ↑ ↓   Aa  W  .*            ✕      │
│ [replace with……]  Replace  Replace all                     │  ← Ctrl+H only
└──────────────────────────────────────────────────────────────┘
```

- Above the textarea, under the toolbar. Ctrl+F opens it with the selection (one line) as the find text, selected.
  Ctrl+H opens it with the replace row. Pressed again while open, the shortcut focuses the find field.
- Every match is marked behind the text (a mirror layer under a transparent textarea, *builder's call*); the current one
  is the textarea's selection, scrolled into view.
- Enter / F3: next; Shift+Enter / Shift+F3: previous; both wrap around. Typing searches as it goes, from the caret.
- Toggles: **Aa** match case, **W** whole word, **.\*** regular expression; `aria-pressed`, a title naming each.
  *Builder's call:* off by default, remembered per browser.
- **Replace** replaces the current match and moves to the next. **Replace all** is one edit, so one Ctrl+Z takes it back.
- An invalid pattern marks the field (`aria-invalid`) and says why below it; nothing is replaced.
- Esc closes the bar and returns the focus to the text, the current match still selected; Esc in the text does too,
  unless a completion list there takes it.
- On a narrow bar (below 36rem: a phone, a split pane) the find field takes a row of its own, the count, arrows,
  toggles and close button the next; every target stays 44 px.
- Engine: JavaScript `RegExp` with the flags `gm` plus `i` and `u`; the same rules as the server (multiline, `\n`,
  replacement syntax), written in one small module with Vitest tests that mirror the server's xUnit cases. The pattern
  itself stays each side's dialect (ADR 0057): `\w`, `\b` and `\d` are ASCII in the bar and Unicode on the server, and
  a pattern mixing named and numbered groups numbers them differently (.NET counts the numbered ones first). The README
  says so.
- Read mode: Ctrl+F is the browser's; Ctrl+H switches to Write and opens the bar with replace.

### The vault find and replace (Ctrl+Shift+F)

- Opens the search sheet in a new mode, **Text**, beside Hybrid, Meaning and Exact, with the same three toggles and a
  **Replace with** field below the query.
- **In:** the open note's vault by default, or its folder, or another vault (a select, *builder's call*).
- Results: one group per note, its path, a checkbox (all ticked once a replacement is typed) and its matching lines,
  the match marked; with a replacement, each line shows before and after (`<del>` / `<ins>`, not colour alone).
- The engine's link warnings and its notes named after the old text show above the list.
- **Replace in N notes** applies the ticked notes in one batch; a toast says what changed. If a note changed since the
  preview, nothing is written and the sheet previews again, saying so.
- Offline the Text chip is dimmed with the usual "needs a connection" title.

### Shortcuts (`web/src/shortcuts/registry.ts`)

| id | keys | does |
|---|---|---|
| `find` | Mod+F | Find in the note (Write mode) |
| `replace` | Ctrl+H, ⌥⌘F on a Mac | Find and replace in the note |
| `find-next` | Enter / F3 | The next match (in the find bar) |
| `find-previous` | Shift+Enter / Shift+F3 | The match before |
| `find-vault` | Mod+Shift+F | Find and replace across a vault |

The registry gains an optional Mac spelling for a shortcut whose keys differ there.

### Accessibility (acceptance)

- The bar is a `role="search"` region labelled "Find in note"; its inputs have labels, not placeholders alone.
- The count ("3 of 12", "No matches") is announced through a polite live region, not on every keystroke but once the
  typing rests.
- Toggles are buttons with `aria-pressed`; marks are not colour alone in the sheet; focus is visible everywhere.
- The sheet's per-note checkboxes are real checkboxes, labelled by the note's path; the apply button names the count.
- Everything works by keyboard; focus returns where it came from on close.

## Left to the builder

The exact layout and styling (match the sheet and the toolbar), how the mirror layer stays in step with the textarea's
scroll and size, and the wording of messages, in the project's voice.
