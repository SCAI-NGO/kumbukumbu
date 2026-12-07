# Python in notes (preview)

A preview, like "Start presentation…" and the chart view: a sketch of what we have in mind, shown to ask the people who use Kumbu², data scientists first, what they want. A ` ```python ` block in a note runs in the browser, sandboxed, and reads the note's front matter and tables, the vault's queries, other notes and files such as CSVs. We promise no stability: the `kumbu` module, the output format and the packages may change in any release until 1.0.0, and the UI says so.

ADR: [0059](../../adr/0059-python-runs-in-a-worker-that-connects-nowhere.md).

## 1. Scope

- **In:** a ` ```python ` block runs on a click in Read mode, and from its block editor in Write mode; the `kumbu` module, read-only (§4); the packages numpy, pandas and matplotlib with their dependencies (§6); output as text and figures (§5); **Keep output**, which writes a snapshot of the output into the note (§5.3); a block editor for Python on CodeMirror 6 (§3.2); the system skill `write-data-science-query` (§8); the admin switch `KUMBU_PYTHON=false` (§7.4).
- **Out, after the feedback:** search and search by meaning from Python (the maintainer: not preview scope, to come); writing notes, properties or files from Python; packages beyond the set, `micropip`; agents running Python (the server has no sandbox for it, §2); running a block when a note opens; HTML or interactive output (widgets, plotly); migrating the Write mode textarea and the other block editors to CodeMirror 6 (the maintainer: 1.0.0).
- **Feedback we ask for**, in the preview note's link and the release notes: which packages; Python or the table formulas (ADR 0058) for which work; whether agents should run blocks; whether search from Python is wanted; what output beyond text and figures.

**Why a preview at all:** we don't know yet how people want to do data work in their notes; a small, honest version that asks is cheaper than guessing an API we then have to keep.

## 2. Decisions and their reasons

| Decision | Reason |
|---|---|
| Runs in the browser with Pyodide, in a dedicated module Worker with a Content-Security-Policy of its own: `wasm-unsafe-eval`, no `connect-src`, no `worker-src` (§7). | The maintainer chose this over a sandboxed iframe and over Python on the server. A Worker has no DOM, no cookies and, under that policy, no network; the iframe would need `frame-src` in the app's policy and an HTML page of its own for no isolation that `connect-src 'none'` doesn't give already; a server sandbox is far too much for a preview. The spike (2026-11-30, §7.3) showed Pyodide needs no `unsafe-eval`. |
| Reads only, and only what the signed-in user can read, through a message bridge to the page (§4). | The maintainer's read scope B: this note, queries, other notes, plus files (CSV) because users will want them at once. Writes are the delicate part and stay out of the preview. As the Worker reaches nothing itself, a block from someone else's shared note can read the reader's data but never connect anywhere; what the reader keeps is the way out (§7.2). |
| Data access is `async`: `df = await kumbu.query("…")`. | The bridge is messages; a synchronous call would need `SharedArrayBuffer`, so cross-origin isolation (COOP/COEP) for the whole app. Pyodide runs top-level `await`, which reads like a notebook (the maintainer: "wie im Notebook"). |
| Output is shown under the block and gone on reload; **Keep output** writes a snapshot (§5.3). | The maintainer's option C: a deliberate write instead of one per run (no history noise), and still something agents can read. |
| Pyodide and the packages are in the image, pinned and checksum-verified at build (§6). | The maintainer's option A: signed with the image, works air-gapped, nothing fetched from a third party at run time. About 30 MB more image. |
| A block runs only when the user presses Run. | Opening a note never runs anyone's code; with a shared vault, the reader decides. |
| Agents don't run Python; they write blocks (the skill, §8) and read kept output. | The server has no sandbox, and agents reach notes through the server. |
| One Python per note, shared by its blocks, as cells of a notebook; **Restart** starts a fresh one. | Variables of the first block are there in the second: the notebook habit data people bring. |
| The block editor is CodeMirror 6 with its Python language, in the frame of ADR 0050, built to be reused. | The maintainer: highlighting and indentation for code; CodeMirror 6 is MIT and accessible (screen readers, keyboard-only). He plans to move the Write mode textarea and the other editors to it for 1.0.0, so the editor component takes its language as a parameter; nothing else moves now. |

## 3. The block

### 3.1 Read mode

A fenced block whose info string's first word is `python` (` ```python `, also ` ```python title="…" `; `py` too) shows its code, highlighted, and a bar above it:

```
[▶ Run]  [Restart]   Preview · Python runs in your browser. Tell us what you need.   0.8 s
```

- **Run** runs the block's code in the note's Python (§5.1); while it runs it is **Stop** (`aria-pressed` not used: the label changes, and so does the accessible name). **Restart** ends the note's Python and starts the next run fresh; shown once a Python is running or has run.
- The first run of a tab says "Loading Python (30 MB, once)…" with progress, then runs; later runs and tabs take the files from the browser's cache (§6.2).
- The time of the last run, or "Running… 3 s".
- The preview line as the chart view's: **Preview.** and the link "Tell us what you need" to the issues.
- Output below the code (§5.2), with **Keep output** and **Clear**.
- With `KUMBU_PYTHON=false`, or a browser without WebAssembly or module Workers, the block is plain code with one line: "Python isn't available here." (with the reason: "switched off on this server" or "this browser can't run it").
- In an embedded note (`![[Note]]`) and in a checkpoint, the block is plain code: what runs is the note shown, as queries do (`nested`).
- In a presentation, the block is plain code.

### 3.2 Write mode: the block editor

Opening the block (the editor toolbar and the caret rules as for tables, ADR 0050, `BlockOverlay.tsx`) shows the block editor (the toolbar's Edit Python block, offered where the caret is in one, on the desktop and in the mobile bar): a `BlockKind` `"python"` whose editor is CodeMirror 6 (`@codemirror/state`, `view`, `commands`, `language`, `lang-python`; no `search` in the preview, as its keymap would take Mod+F and Mod+D, the palette's star; `autocomplete` off) in the overlay's frame, with the same bar as Read mode (Run, Restart, output below), so code can be tried before Done. Done writes the block's new text back, as every block editor does: only the code between the fences changes. Ctrl/⌘+Enter stays the overlay's Done; Shift+Enter in the editor runs the block (registered in `web/src/shortcuts/registry.ts`, scope "Python editor"), as in Jupyter. Tab indents in the editor; Ctrl+M (CodeMirror's `toggleTabFocusMode`, also in the registry) makes Tab move focus instead, and the editor's label says so, so the keyboard never gets stuck. Esc is the overlay's, as in every block editor: Cancel, with the question before a change is thrown away. The editor shows the output but has no Keep output (our call: the overlay writes back only the block's own range, ADR 0050; keeping is a Read mode action, §5.3).

The editor component is `web/src/editor/CodeEditor.tsx`: props `value`, `onChange`, `language` (`"python"` now), `label`; theme from the app's tokens (light and dark). It knows nothing of Python or notes, so 1.0.0 can put Markdown into it.

### 3.3 Accessibility (acceptance criterion)

- Run, Stop, Restart, Keep output and Clear are buttons in the tab order with visible focus; no new focus traps.
- One `aria-live="polite"` region per block says "Loading Python…", "Running", "Finished in 0.8 s", "Stopped", "Failed: ZeroDivisionError", "Output kept in the note".
- Output text is a `<pre>` with a label ("Output of the block"); a figure is an `<img>` with an alternative text (§5.2).
- Focus stays on Run/Stop through a run; nothing moves it.
- Contrast and themes as the app's tokens; no colour alone carries meaning (stderr has a "stderr" label besides its colour).

## 4. The `kumbu` module

Imported for the user (`kumbu` is there without `import`, and `import kumbu` works too). Everything that reads is a coroutine. Paths are vault paths as everywhere in Kumbu² (`/Work/Data/run.csv`); a relative path is relative to the note's folder.

| Call | Gives |
|---|---|
| `kumbu.note_path` | the note's path (a `str`). |
| `kumbu.frontmatter` | the note's front matter as a `dict`, read when the run starts. |
| `await kumbu.table(ref=0, note=None)` | a table of this note (or `note`) as a pandas `DataFrame`: `ref` an index (0 the first table) or a block id `"^dezember"` (the `^id` on the line after the table). Columns by header; values typed by the table's column formats (ADR 0052): numbers, percent as fraction, dates as `datetime64`, text otherwise; the values as the cells hold them (once table formulas land, ADR 0058, their computed values are written into the cells, so nothing here depends on them). Column names are made unique the way pandas reads a CSV: an empty header becomes `column_N` (N the 1-based position) and a repeated one gets `.1`, `.2` in column order, and a generated name never reuses a name already in the table (the suffix or N counts on), because a DataFrame needs distinct names to be addressed by them. A column is inferred as number, date or bool where its format says nothing only if every non-empty cell is a raw value of that kind, and a number with a leading zero (`007`) or more than 15 significant digits stays text, because it is an identifier or would lose digits as a float. |
| `await kumbu.tables(note=None)` | every table of the note, a list of `DataFrame`s. |
| `await kumbu.note(path)` | another note: an object with `.path`, `.frontmatter` (`dict`), `.text` (`str`, the Markdown without front matter) and `await .table(ref)`. |
| `await kumbu.query(path, view=None, **args)` | runs a named query (a query note, or a note with a ` ```base ` block) as the app runs it (ADR 0053), its parameters as keyword arguments: a `DataFrame` with the view's columns plus `file.path`; group and summary rows left out. All rows, not the view's `limit` (`rows` set to the bound), at most 100,000 rows, beyond which it raises `kumbu.TooLarge` rather than handing back a cut frame (our call: a silently cut DataFrame is wrong data). Arguments: `str` as it is; `int`, `float` and `bool` as their text; `date`/`datetime` as ISO 8601; a list or tuple of those as a multitext list; anything else `TypeError`. |
| `await kumbu.csv(path, **options)` | a file of the vault read with `pandas.read_csv(…, **options)` (`sep=";"`, `decimal=","`). |
| `await kumbu.file(path)` | a file's bytes (`bytes`). |
| `await kumbu.use(path, name=None)` | a `.py` file of the vault as a module, which `import` then finds (added for 1.0.0: Python read mode spec §5). |
| `kumbu.show(df)` | shows a `DataFrame` or `Series` as a table in the output (§5.2); not a coroutine, reads nothing. |

Failures are Python exceptions with Kumbu²'s sentence: `kumbu.NotFound` ("No note or file /Work/x.csv"), `kumbu.NotAllowed`, `kumbu.TooLarge` (a file over 50 MB, the preview's bound per read), `kumbu.QueryFailed` (the engine's message and position). Nothing in the module writes. The page answers five reading calls, `table`, `tables`, `note`, `query` and `file`; `csv` is `file` parsed in the Worker, and `show` stays there too.

**The bridge.** Each call is a message from the Worker to the page (`{ id, call, args }`); the page validates it (known call, argument types and lengths, a path that parses as a vault path, at most 50 MB per answer, at most 8 calls in flight) and answers with the app's own readers: the note and file API with the session, the query router (`appRouter.ts`), offline from the kept copy where those work offline. The page never forwards a URL, header or method from the Worker: it only knows these five calls (the front matter comes with the run). A run's calls end with the run (Stop, Restart).

## 5. Running and output

### 5.1 A run

The note has at most one Python (one Worker) per tab, started on the first Run. A run sends the block's code, the note's path and front matter; the Worker runs it with Pyodide's `eval_code_async` (what `runPythonAsync` uses) and answers output as it comes. Runs of one note are queued: a second Run waits for the first. **Stop** terminates the Worker (the only reliable way to end a loop); the next run starts a new one, without the earlier variables, and the block says "Python was stopped: variables are gone." Restart does the same on purpose. *Stop and Restart end the note's whole Python*, not one block's run: another block's running run and every run waiting in the queue end with it ("stopped"), and all variables are gone. *Why:* there is one Python per note, shared by its blocks, and the only reliable way to end a loop is to terminate that one Worker; a run can't be ended alone. Leaving the note ends its Python; until then the open note holds it in every mode (Read, Write, split view, a block editor open or closed), so a block's variables are there for the next block's run, in Read mode or in its editor. No timeout: Stop is the user's. A Worker that dies (out of memory) says "Python stopped: it ran out of memory." and is restarted on the next run.

### 5.2 What is shown

- `stdout` and `stderr` as text, in order, stderr marked; at most 1 MB per run, then "Output cut after 1 MB".
- The value of the block's last expression, as a notebook does, as its `repr()`. Text only: no HTML from Python is rendered, and no Markdown, links or images in text are interpreted.
- **Tables:** a `DataFrame` (or `Series`) as the last expression, or passed to `kumbu.show(df)` (any number of times, in order with the text), is shown as a table: the app builds a real `<table>` with a caption ("Table 1 of the block, 12 rows") and header cells from the frame's columns and values as strings, never from Python's HTML. The index is a column when it is named or not a plain range. At most 1,000 rows and 50 columns are shown and kept, then "Showing 1,000 of 52,340 rows". (The maintainer asked whether Python can write tables: not into existing tables in the preview, but its tables become real Markdown tables with Keep output, §5.3.)
- Figures: matplotlib runs with the `agg` backend; after the run every open figure is saved as PNG (at 2× for sharp screens, at most 20 figures) and closed; `plt.show()` does nothing else. Each figure's alternative text is built from it: "Figure 1: " plus its suptitle or axes' titles and axis labels, or "Figure 1 of the block, without a title".
- An exception as its traceback, the lines of the block's code numbered as in the block.

### 5.3 Keep output

**Keep output** writes the output shown into the note, right after the block:

````markdown
```python
df = await kumbu.table("^dezember")
df.plot(x="Day", y="Spent")
df["Spent"].sum()
```

```output
1234.5
```

| Day | Spent |
| --- | --- |
| 1 | 400.5 |
| 2 | 834 |

![Figure 1: Spent by Day](Budget-output-1-1.png)

<!-- end of output -->
````

- The text in a ` ```output ` block (a fence long enough for its content); each table as a Markdown table after it, a blank line around it, cells with `|` escaped and line breaks as spaces, so it opens in the table editor and can be charted and exported as CSV; the figures as PNG files next to the note, named `<note name>-output-<block number>-<figure number>.png`, linked with their alternative text. Plain Markdown, readable as such in Obsidian and by agents (`cat`).
- The output's order is text, tables, figures, whatever the order of the run (a kept output is a summary, not a transcript).
- An output block already right after the block (from its ` ```output ` fence through the line `<!-- end of output -->`, with the tables and figure links a keep writes between) is replaced, not added to; figure files of the same name are overwritten through the files' versions (their history keeps the old ones). Files of figures the new output no longer has are left alone. *Why the marker:* a second keep must never take what the person wrote after the output (a table of their own, say), so the output ends where a comment says it ends, a comment being hidden in Read mode and in Obsidian. A fence without its marker (edited by hand) is replaced alone, and nothing after it is touched. The fence is written even without text (` ```output ` and its closing fence), as the anchor a second keep finds.
- Text from Python is text in the note: cells, column names and a figure's alternative text have line breaks as spaces and every character Markdown or Obsidian reads as syntax backslash-escaped (`\ ` * _ [ ] ! < > # | ~ = $ %`). *Why:* a value read from another note must not embed, link or tag in this one. A cell or column name that holds an address (a scheme such as `https:`, `www.`, an `@`) is written as code instead, its pipes escaped: GFM links a bare address in the text after escapes are read, so escaping can't stop it (audit 0.8.0 L8-06). Every line end of the text, a lone carriage return and a line or paragraph separator included, is one of the fence: a carriage return the fence kept would end a quote's or a list item's fence there, the rest live Markdown (L8-03). Figure link targets are percent-encoded (`#`, `?`, parentheses, spaces), so a note's name can't end or split the link.
- The kept text takes the note's line ending and the block's container: a block in a blockquote or a list item gets its output with the same `> ` or indentation on every line, and a second keep finds and replaces it there. *Why:* the output stays in the block's container instead of ending it.
- Read mode only: one write of the note at its version (a conflict as for every write), after the figure files are saved.
- Without write rights, Keep output isn't offered.

## 6. Pyodide in the image

### 6.1 Build

- The web app depends on the npm package `pyodide`, pinned exactly (`314.0.8`, Python 3.14; lockfile integrity covers it), which brings `pyodide.mjs`, `pyodide.asm.mjs`, `pyodide.asm.wasm`, `python_stdlib.zip` and `pyodide-lock.json`.
- A build script (`web/scripts/pyodide.mjs`, run by `pnpm build`) copies these to `dist/assets/pyodide-<version>/` and fetches the 13 wheels of numpy, pandas and matplotlib and their dependencies for that version, checking each against the SHA-256 in `pyodide-lock.json`; a mismatch fails the build. A cache folder keeps them between builds; CI and `docker build` fetch them once. About 30 MB.
- `THIRD-PARTY-NOTICES.md` names Pyodide (MPL-2.0), CPython (PSF), numpy, pandas, contourpy, kiwisolver, matplotlib's own licence, Pillow (MIT-CMU), fonttools (MIT), and the rest of the 13 with theirs; CodeMirror (MIT).

### 6.2 Caching

The app shell's service worker doesn't precache these files (most people never press Run); it keeps them on first use in a cache of their own, by version, so Python then starts offline; a new version's files replace the old. The page fetches them (it may connect to `'self'`) and hands them to the Worker, which can't fetch (§7). The service worker answers its kept files with its own copy of the server's policies (`web/sw/policy.ts`, `web/sw/kept.ts`): it gets the Python worker policy for the Worker's script and the Pyodide files too, in step with the server's (its equality test covers it), or Python wouldn't start offline.

### 6.3 Server

`.wasm` is served as `application/wasm`; the files under `/assets/pyodide-<version>/` and the Worker script get the Python worker policy (§7). `GET /api/version` (or the app's existing settings answer) says whether Python is on.

## 7. Security

### 7.1 The Worker's policy

`Security.PythonWorkerPolicy`:

```
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'
```

for the Python Worker's script (`/assets/pythonWorker-*.js`, matched as `IsKdfWorker` matches its file) and the Pyodide files (`/assets/pyodide-*/`). A dedicated Worker runs under its own script's policy, so the app's page and its other scripts keep theirs, which compiles no WebAssembly. `connect-src` falls back to `'none'`: no `fetch`, XHR, WebSocket or EventSource, the app's own origin included; `worker-src 'none'`, so Python can't start one of the app's Workers that has the app's policy. `script-src 'self'` lets it load the app's own scripts only, which can't connect from inside it either; but a module `import()` under it requests any URL of the origin with the session's cookie (audit 0.8.0 L8-07). No code of a note reaches one: Python has no `eval`, and Pyodide 314.0.8 keeps its one wrapper of `import()` to itself. Should a later Pyodide offer one, the server refuses a script or worker load (`Sec-Fetch-Dest`) of `/api`, `/mcp` and `/dav`, which no page of the app makes. The policy is one header, which a proxy may replace with a weaker one of its own, so the Worker removes every way to connect too and checks at start that a connection is refused (§7.2).

### 7.2 What the page does

- It replaces the Worker's `fetch` before loading Pyodide with one that answers only the Pyodide files it handed over, and 404 otherwise; Python's `js.fetch` reaches that one. Before, with the real one kept where no code of a note reaches it, it checks that a request to its own origin is refused; if it isn't, the policy is not the server's (a proxy replaced it), and the block says "this server lets Python connect" and names who can fix it, and runs nothing. It removes every other way to connect as well (`XMLHttpRequest`, `WebSocket`, `WebSocketStream`, `EventSource`, `WebTransport`, `importScripts`, `Notification`, `FontFace`), so the policy is not the only fence (audit 0.8.0 L8-07).
- Before Pyodide loads, the Worker removes from its global scope `caches`, `indexedDB`, `BroadcastChannel`, `SharedWorker`, `Worker` and, where there are any, `cookieStore` and the legacy file system (`requestFileSystem`, `requestFileSystemSync`, `resolveLocalFileSystemURL`, `resolveLocalFileSystemSyncURL`, each also with the `webkit` prefix), and from its navigator `locks`, `storage`, `storageBuckets` (buckets with their own IndexedDB, caches and file system on the origin's quota) and `serviceWorker`, each from the object and the prototypes that define it. The Worker is of the app's origin: its policy stops connections, but not the origin's storage and channels, through which a block could poison the cache Pyodide's files are kept in (every later start would run its interpreter), wipe the offline store, forge messages on the app's channels (`kumbu-mirror:*`, `kumbu-mode`, `kumbu-discreet`) or hold the offline leader's lock. A property that can't be removed fails the Worker's start, so Python doesn't run with it.
- The page checks every Pyodide file against the SHA-256 the build lists in the app's own script (core files hashed at build, wheels by the lock; `files.json` lists the same) before handing it over, because any page of the origin can write the cache they are kept in. A kept file that doesn't match is deleted and fetched again from the network, once; one that still doesn't ends the start with "Python's files don't match this build." The app shell's worker checks them against the same list (the Worker imports `pyodide.mjs` and `pyodide.asm.mjs` through it, not from the page's bytes): a kept file that doesn't match is deleted and fetched again, fetched bytes that don't match answer 503, and a file the list doesn't name is passed on from the network, never kept.
- It bounds what a run sends, as the Worker does, since the Worker may post anything: text past 1 MB is dropped after one cut notice, figures after the 20th and any PNG over 10 MB, a figure's alt text past 300 characters, tables after the 50th and any past 2 MB of the run's table text (names and text cells: a cell has no bound of its own, and 50 tables of 10 MB cells would freeze the tab), tables past 200,000 cells a run (a number or an empty cell holds no text and is drawn all the same), and a table whose total isn't a whole number at least its rows; a message out of the protocol's shape is dropped. Figures are drawn again one at a time: twenty canvases of 4,096 × 4,096 at once end a tab on a phone.
- It takes the Worker's messages by the run (audit 0.8.0 L8-04): the note's code can post anything the Worker can. `loaded` and `unavailable` count only while Python loads; `unavailable` after that ends the Worker as a crash does, with the app's own sentence, and before it is one line of at most 300 characters. Every other message, calls included, counts only with the id of the run the page sent last, which the Worker puts on each message of the run and no block's code has seen, and only until that run's `done`; between runs no call is answered. A note's blocks share one Python (§5.1), so running a block trusts the blocks of the note run before it: a task one of them left running writes into a later run's output.
- It drops from text, cells, column names and figure text what nobody sees (audit 0.8.0 D6): format and directional characters (zero-width, bidi marks and overrides, the tag block, the soft hyphen), the other default-ignorable ones (variation selectors, Hangul fillers), private-use and unassigned code points, lone surrogates, and control characters but tab and line ends. Before it shows them, so what is shown is what is kept. Keep output writes no blanks at a line's end and a cell's white space as the table showed it (one space, none at either end).
- It answers only the bridge's calls (§4), validated, read-only, with the user's rights: a block can read what the user can read, nothing more. A query run from a block may not search by meaning (§1: not in the preview): the bridge marks the run `meaning: false`, and the server refuses a query with `meaning:` before its text goes to a provider (audit 0.8.0 D7), as a query's argument would otherwise carry what the block read to the vault's embedding provider. A block from someone else's note reads the reader's data but can't connect anywhere: the way out is the output, which the user sees and may keep. So what Keep output writes is what the block showed (R16): a figure's alt text is shown as its caption, and every figure is drawn again by the page before it is shown or kept (decoded, drawn into a canvas, encoded as PNG), which drops bytes after the image's end and chunks that aren't pixels; what isn't a PNG of at most 16 million pixels, or doesn't decode, is left out with a line in the output saying so. Tables are kept as shown (at most 1,000 rows, the "Showing" line says how many of how many) and text as shown, cut at 1 MB with its notice. What remains: the person has seen what is kept as it was drawn, and what a drawing or a text can hide, it can carry: data in a figure's pixels (a faint pattern, a colour off by one), and in text the spaces inside a line, the digits of a number or the order of rows. Dropping what nobody sees narrows that channel and can't close it, so keep output only from blocks you trust (the audit's D6: the sentence that everything else kept was seen didn't hold).
- Output is text and PNG bytes from the Worker, shown as text and as `blob:` images of the PNG the page drew again (`img-src blob:` is in the app's policy); nothing from the Worker becomes HTML.
- A browser that holds the Worker to the page's policy instead (no `wasm-unsafe-eval`) fails to compile Pyodide: the block says "this browser can't run it". It never loosens a policy.

### 7.3 The spike (2026-11-30)

Chromium (Playwright's), Pyodide 314.0.8: a module Worker under `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'` loaded Pyodide in 2.5 s and numpy, pandas, matplotlib in 1.7 s more, from bytes handed in through a replaced `fetch`; built a DataFrame and saved a matplotlib PNG; the real `fetch` was refused for another site and for its own origin. Pyodide's `eval` (Emscripten's `EM_ASM`/`EM_JS`, run-script) is not reached by these packages. The plan repeats this probe in CI against the built app with the server's policy (§9).

### 7.4 The switch

`KUMBU_PYTHON=false` (default `true`): the app shows blocks as code with "switched off on this server", and the server serves no Pyodide files (404). The Worker's script is still served: the app shell's service worker keeps it with the rest of `/assets`, and a file that doesn't answer fails that worker's install, and offline mode with it; without Pyodide the script runs nothing. Offline, the app goes by the switch as the server last said it, so files cached before don't run once it is off. For servers whose admins don't want code run in their users' browsers at all, though it runs nowhere else.

## 8. The skill `write-data-science-query`

A system skill (`src/Kumbu.Core/Skills/System/write-data-science-query/SKILL.md`, beside `create-query`; the tour names it). Description: write a ` ```python ` block for the user that analyses their notes' tables, queries and CSV files with pandas and plots them with matplotlib; for when the user wants numbers, statistics or a plot from their data. Body:

1. Find the data: `query properties`, `query ls`, `cat` the note and its tables, `ls` for CSVs.
2. Prefer a query or a table formula (ADR 0058) where it is enough; Python for what they can't (statistics, joins, plots).
3. The block and the `kumbu` module: every call (§4) with `await`, examples for a table, a query with parameters, a CSV with `sep=";"`; the packages available; figures with `plt`; the last expression shown.
4. Agents can't run it: say so, write the block, and ask the user to press Run and, if they want it kept, Keep output; read the kept ` ```output ` block afterwards to go on.
5. It is a preview: the API may change.

Its test as the other system skills' (`SkillDirectoryTests`, `SkillsCommandTests`).

## 9. Tests

- **Vitest:** the bridge's validation (unknown call, wrong types, a path outside the vaults, over 50 MB, too many in flight); the conversion of a table (formats, percent, dates, formula columns) and of a query run (cells, `file.path`, groups left out) to the column data the Worker turns into a `DataFrame`; Keep output's text (fence length, replacing an existing output block and figure links, file names); the block's bar and states with a fake Worker (Run, Stop, Restart, queue, failure, the live region's sentences); the switch and "can't run here"; `CodeEditor` (value, change, label, tab-focus mode).
- **xUnit:** the policy on the Worker script and on `/assets/pyodide-*/` and not elsewhere; `application/wasm`; the switch's 404.
- **Probe in CI** (Playwright, Chromium, the built app served with the server's headers): a block runs `import pandas, matplotlib`, reads a table through the bridge, makes a figure; `js.fetch("https://example.org")` and `js.fetch("/api/version")` fail; `js.Worker` fails; no CSP violation on the page. Pyodide's real files only here, not in the unit tests.

## 10. Left to the builder

- How the Worker turns column data into a `DataFrame` (Arrow is not needed; JSON columns of typed values suffice).
- The exact progress display while loading; the cache's name.
- Where the block's run state lives (a store per note in the tab).
- How the block number for Keep output's file names is counted (python blocks of the note in order, from 1).
