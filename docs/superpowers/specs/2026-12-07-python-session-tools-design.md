# Python session tools: scipy, completion, variables

**Status:** built on 2026-12-07 for 1.0.0, Run 1 workstream WS2 (gap report items D8, D12, D13); the defaults of the run approved by Chris on 2026-12-07. ADRs [0108](../../adr/0108-lazy-pyodide-packages-load-on-import.md) and [0109](../../adr/0109-the-page-inspects-the-idle-python-session.md). Builds on the [Python preview](2026-11-30-python-preview-design.md) and [Python read mode](2026-12-06-python-read-mode-design.md) designs.

## Goal

An engineer works in a note as in a notebook: signal work with scipy, completion that knows the session's data, and a look at the variables without printing them. Three small tools, one session.

## 1. Decisions

1. **scipy loads on import (D8).** The web app's Pyodide folder gains scipy (14.0 MB, its one wheel the other packages don't bring). It is not loaded with Python: before each run, and before `kumbu.use` runs a module, the Worker lists the code's imports (`pyodide.code.find_imports`) and asks the page for a lazy package it imports, once. Why: most blocks never import scipy, and Python's first start stays the 30 MB it was; a `find_peaks` prototyped in a note runs unchanged as an import filter.
2. **One Pyodide folder in the image.** The import filters read the web app's folder through `/app/pyodide`, a link the Dockerfile makes, instead of a second copy with numpy, pandas and scipy. Why: the web folder is now a superset of the filters' packages; the image loses the 34 MB copy and gains scipy's 14 MB, about 20 MB smaller than before. Tested: the filter tests pass with Deno 2.9.8 reading the folder through a link, as CI now builds it.
3. **Completion from the live session (D12).** The block editor (CodeMirror) completes as you type: after `import`/`from` the loaded modules and scipy, after `name["` a DataFrame's columns or a dict's keys, after `name.` the attributes (`__all__` of a module, so `kumbu.` lists its API) with signatures, else the session's names, the builtins and the keywords. Python answers from the text before the caret on its line. Before Python runs, and while a run goes, the editor completes Python's builtins and the code's own names. No language server, nothing loaded for it. Why: the session knows what the code will meet (a frame's real columns), which static analysis can't; JupyterLab's kernel completion does the same.
4. **Variables panel (D13).** **Variables** in the note's bar (beside Run all) opens a panel under the bar: each variable's name, type (with the dtype of an array or Series), shape and size, a plain value (a number, a short string) under its name. A DataFrame's or Series' name is a button that shows its first 10 rows. Modules, classes, functions and names starting with `_` are left out, as VS Code and JupyterLab do by default. The list is asked again after every run; Restart empties it. The note's menu and the palette have it too ("Python variables"), opening and closing the same panel; open state is per note for the page, not kept. Why under the bar, not a dialog: it stays open while you run blocks.
5. **Asked only while idle.** The page asks the Worker only when Python is loaded and no run goes, with an id of its own per question, and gives up after two seconds. Why: a question would otherwise wait behind a long run, and a stale answer is worse than none.

## 2. scipy (D8)

`web/scripts/pyodide.mjs` lists a lazy package's wheels with `package: "scipy"`; the page reads those only on request (`session.ts` `pyodideFiles(lazy)`), checked against the build's SHA-256 as every Pyodide file is, and kept in the same cache (the service worker checks them too). The Worker asks with a protocol call `package` of the run; the page answers it itself, never through the bridge, for a listed lazy package only and once per Worker. The bar says "Loading scipy (14 MB, once)…" until the run says anything more. A package that can't be loaded says why on stderr; its import then fails as a missing module's does.

Image: the web app's Pyodide folder grows from 29 MB to 43 MB; the import filters' own 34 MB folder goes.

## 3. Completion (D12)

`web/src/python/completion.ts` is the CodeMirror source; `kumbu._complete` in `kumbu.py` answers. The protocol message is `inspect` (`what: "complete", before`) and `inspected`. The page keeps at most 500 completions with known kinds, labels of at most 200 characters and details cut to 200, without what nobody sees. Nothing is asked in a comment or a string (but after `["`), nor for an empty word unless asked (Ctrl+Space).

## 4. Variables (D13)

`web/src/python/VariablesPanel.tsx`, `kumbu._variables` and `kumbu._head`. Sizes are the frame's memory (`memory_usage`), an array's `nbytes`, else `sys.getsizeof`. A head is shape-checked as a run's table and shown with the output's table.

## 5. UX review

- U1 The panel's button sits beside Run all, where the note's Python lives; it is pressed while open. Accepted.
- U2 Before Python runs the panel says how to start it, not "empty". Accepted.
- U3 A frame's head opens under its row, not in a dialog, so the list stays in view; with a long head the panel scrolls (at most 40 % of the screen). Accepted.
- U4 Completion appears as you type in the block editor only, never in Read mode or the note's text. Accepted.
- U5 Esc closes the completion list first, then cancels the window, as before. Accepted.
- U6 Variables is in the note's menu and the palette as well, as Run all is (coordinator's call, 2026-12-07, open for Chris to revisit).

## 6. Tests

Vitest: `session.test.ts` (the package call: handed once, refused for another name, the reason when files fail; inspect: not before load or during a run, own id only, shapes, cuts, timeout, a listener after a run), `completion.test.ts`, `VariablesPanel.test.tsx`, `scripts/pyodide.test.mjs` (lazy wheels listed). Browser (`pnpm test:python`, real Pyodide): scipy is not fetched until imported, then works in a block and in a `kumbu.use` module after Restart; the panel lists variables and a frame's rows and empties on Restart; completion answers a frame's columns, `kumbu`'s signatures and scipy among the modules. Server: the import filter tests through the linked folder.

## Manual verification

1. Run a block with `import numpy as np`; then one with `from scipy.signal import find_peaks`: the bar says "Loading scipy (14 MB, once)…" the first time only.
2. Press Variables in the note's bar: the variables with type, shape and size; click a DataFrame's name: its first rows. Run another block: the list follows. Restart: the panel says Python hasn't started.
3. Open a block in Write mode after a run, type `df["` (a frame of the session): its columns; `kumbu.ta`: `table` with its signature; Esc closes the list, a second Esc the window.
4. On the phone (380 px): the panel scrolls within the bar's space; the completion list fits.
5. `curl … --filter spikes` on the server still runs (the filters read the linked folder).
