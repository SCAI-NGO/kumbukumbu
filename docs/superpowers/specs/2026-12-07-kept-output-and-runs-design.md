# Kept output and runs: out of date, provenance, output-only blocks, hand-off, keys

- **Date:** 2026-12-07
- **Items:** D1, D2, D10, D11, D15 of the 1.0.0 gap report (Run 1, workstream WS1)
- **Decided by:** Chris approved the run's defaults; the details below are this design's, with their reasons
- **ADRs:** [0105](../../adr/0105-a-kept-output-names-its-code-its-sources-and-what-made-it.md), [0106](../../adr/0106-python-output-shows-only-the-output-where-a-note-is-read.md)

## 1. What we build

A kept output (Keep output, ADR 0059, its marker ADR 0079) says what made it and notices when it no longer matches: its code changed, or a note or file it read did (D1, D2). An author can mark a block as one whose readers want the result, not the code (D10). A block that fails offers to hand the failure to the agent (D11). In Read mode, Shift+Enter and Ctrl/⌘+Enter run blocks as in a notebook (D15).

## 2. The marker (D1, D2)

The end marker keeps its line and its first words, and gains up to three fields, always in this order, each left out when there is nothing to say:

```
<!-- end of output, ran 2026-12-07T21:04:11Z, code 3f9a1c2e7b4d5a60, with Python 3.14.2 Pyodide 314.0.8 numpy 2.4.6 pandas 3.0.2 matplotlib 3.10.8, read /Work/runs.csv@6Q2… /Work/Lab%20notes.md@9Xk… query:/Work/Open.base this:^runs@0be1… -->
```

- **code**: the first 16 hex digits of SHA-256 over the block's code as Read mode sees it (the fence's content, its container's prefix taken off, no final line end). 64 bits tell an edit from none; nobody needs to find a block by it.
- **with**: what made it, name and version in pairs: Python and Pyodide, then the packages the browser loads (today numpy, pandas, matplotlib; scipy joins when the bundle carries it). Taken at build time from Pyodide's lock file (`__PYODIDE_STACK__`), never from the Worker, which runs the note's code and could say anything.
- **read**: every source the run read through `kumbu.*`, first read first, each once:
  - `/Vault/path@version`: a note (`note`, `table`, `tables` of another note) or a file (`file`, `csv`) at the version the server answered with (the note's `version`, the file's `ETag`). Without a version (a file read from the offline copy) the path stands alone.
  - `query:/Vault/path`: a named query. Its rows depend on notes that may not exist yet, so its version can't say whether it changed; it is named, and not checked (§3).
  - `this:<ref>@hash`: a table of the block's own note (`kumbu.table(0)`, `kumbu.table("^runs")`, `kumbu.tables()` as `this:*`), with the first 16 hex of SHA-256 over the table as Python got it. The note's own version can't be used: keeping the output writes the note, and would mark every keep out of date at once. `this` alone: the block read its own note's text, which holds its own output, so it is named and not checked.
  - Paths and versions are percent-encoded outside `A–Z a–z 0–9 / . _ ~ ! ' ( ) * -` and `:` `^`, so a space, a comma, `@` or `>` can't split a field or end the comment.

A marker from before (time only, or nothing) stays valid; Read mode then says nothing about staleness or provenance. The parser (`endMarker`) reads every form; one with fields it doesn't know is not a marker, as before.

Why in the marker: it is already the one line Keep output owns, hidden in Obsidian and in Read mode, read by agents with `cat`, carried by every copy, export and sync. A second line or a sidecar file would have to be kept in step; frontmatter belongs to the note, not to one block.

## 3. Out of date (D1)

Read mode compares, for each kept output with a new marker:

1. **code**: the block's code now against the marker's `code`.
2. **notes and files**: each `path@version` against the vault's version list (`GET /api/vaults/{vault}/versions?attachments=1&text=1`, one request per vault, cached 30 seconds and refreshed with the note). A path missing from the list is gone, which counts as changed.
3. **own tables**: each `this:` table hashed again from the note as shown.

The first difference found is said in one quiet line under the output's header, in this order: "Out of date: the code changed since this run", "Out of date: runs.csv changed since this run" (the file's name, `and 2 more` where several did), "Out of date: runs.csv is gone". Queries and `this` are never the reason. Offline, or when a version list can't be read, sources are not compared (the code still is): no line is better than a wrong one.

The note bar's Run all gains a sibling while any output of the note shown is out of date: **Run out-of-date blocks** (also in the note's menu). It runs those blocks in order, each once the one before has ended, as Run all does, and stops at a failure. It doesn't keep: the reader looks at the new output and keeps it, as after any run.

Agents read the marker's fields in `cat`; the skill `write-data-science-query` says what they mean and how to compare a version (`history <path>` lists a note's or file's versions, the current one marked). A server-side "out of date" line in `cat` is not part of this run.

## 4. Provenance (D2)

The kept output's header ("Kept output · ran 21:04") gains **Info**, a disclosure that opens two lines:

- **Made with** Python 3.14.2, Pyodide 314.0.8, numpy 2.4.6, pandas 3.0.2, matplotlib 3.10.8
- **Read** runs.csv (version 6Q2…), Lab notes, Open (query), table ^runs of this note

Each source by its name, its full path and version in the title (tooltip). Folded by default: it is for the colleague who checks, not for every reader. Print follows the screen.

## 5. Output-only blocks (D10)

` ```python output ` (the word `output` in the fence's info string after the language) is the author's choice that readers want the result:

- **Read mode, where the block runs**: the bar, the code's fold line and the output, as today; the code starts folded and its fold line says "Code · 12 lines · output only" so the reader knows why. Opening it is still kept per device.
- **Print**: the code and its fold line are left out, even when open on screen; the kept output prints.
- **Where the block doesn't run** (a published page, an embedded note, a presentation): instead of the code, a folded "Code · 12 lines" disclosure (`<details>`), one click away; the kept output below as today.

Obsidian and other tools show the fence as Python code (the info string's second word is theirs to ignore). A block without `output` is unchanged everywhere.

Why the info string: it is the author's, written once, in the Markdown, read by every Kumbu² view; a frontmatter key would be per note, not per block; a per-device fold is the reader's, which is what D10 is not.

## 6. Hand a failed block to the agent (D11)

When a run fails with a traceback, the output's actions gain **Hand to agent…** next to Keep output and Clear, for a note that can be handed off (ADR 0100: a Markdown note the reader may write). It opens the existing hand-off dialog with the task filled in (only where the note has no task yet, as the dialog does for dictation):

> Python block 3 fails. Fix its code so it runs; I will run it again.
>
> The traceback ends:
> ```
> …the last 8 lines, each cut at 200 characters…
> ```

The agent fixes the code with `edit`; the person runs it. Agents still never run blocks. The task stays under the hand-off's 4,000 characters.

## 7. Keys in Read mode (D15)

With focus inside a Python block in Read mode (its bar, its fold line, its output):

- **Shift+Enter** runs the block and moves focus to the next block's Run button (the last block keeps focus).
- **Ctrl+Enter** (⌘+Enter on a Mac) runs it and keeps focus.

Both do nothing while the block runs (Stop stays a click, as Enter on the focused Stop button). Listed in the shortcuts window under "Python blocks in Read mode". Neither key has a meaning in Read mode today, and the block editor's Shift+Enter is unchanged.

## 8. Tests

Vitest: the marker written and read in every form (`keepOutput.test.ts`), the source list and its encoding, the staleness rules (`provenance.test.ts`), the bridge recording what it read (`bridge.test.ts`), the session handing the sources to the run, the view's frame, Info and out-of-date line (`remarkPythonOutput.test.ts`, `MarkdownView.python.test.tsx`), output-only in the fallback and print classes, Hand to agent's task, and the keys (`PythonBlock.test.tsx`).

## Manual verification

1. A note with a block that reads `kumbu.csv("runs.csv")`: Run, Keep output. The header shows Info; open it: Python, Pyodide and the packages, and `runs.csv`.
2. Change one cell of `runs.csv` elsewhere (another tab). Back in the note: "Out of date: runs.csv changed since this run", and the note bar offers Run out-of-date blocks. Run it, Keep output: the line goes.
3. Edit one character of the block's code in Write mode: "the code changed since this run".
4. Write ` ```python output `: Read mode says "output only" on the fold line; Print shows only the kept output; publish the note: the published page shows the output and a folded Code.
5. Make a block raise `1/0`: Hand to agent… opens the dialog with the block number and the traceback's end.
6. In Read mode, Tab into the first block, Shift+Enter: it runs, focus moves to block 2's Run. Ctrl/⌘+Enter runs block 2 in place.
7. A note kept before this change still shows its output and its time, without Info and without an out-of-date line.
