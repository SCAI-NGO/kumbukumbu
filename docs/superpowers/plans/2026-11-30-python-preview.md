# Python in notes (preview) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A ` ```python ` block in a note runs in the browser with Pyodide, reads the user's data read-only through a `kumbu` module, shows text, tables and figures, and keeps a snapshot in the note on request.

**Architecture:** A dedicated module Worker (`pythonWorker.ts`) under a policy of its own (no network, no workers, `wasm-unsafe-eval`) runs Pyodide from bytes the page hands it. The page side is a per-note session (start, queue, stop, restart), a bridge that answers five validated read calls with the app's readers, and the block UI in Read mode and in a CodeMirror 6 block editor. The server adds the policy, the switch and `application/wasm`; the build adds the pinned Pyodide files.

**Tech Stack:** Pyodide 314.0.8 (npm `pyodide`, exact), numpy/pandas/matplotlib wheels from its lock; CodeMirror 6 (`@codemirror/state`, `@codemirror/view`, `@codemirror/commands`, `@codemirror/language`, `@codemirror/lang-python`); React 19, Vitest, Playwright; ASP.NET (.NET 10), xUnit.

**Spec:** `docs/superpowers/specs/2026-11-30-python-preview-design.md` (ADR 0059).

## Global Constraints

- British English everywhere in code, UI and docs; `// SPDX-License-Identifier: AGPL-3.0-or-later` atop new source files.
- Worker policy, verbatim: `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'`. The app's own policy does not change.
- Pyodide files live under `/assets/pyodide-314.0.8/`; the Worker script is `/assets/pythonWorker-*.js`.
- Bounds: 50 MB per read; 8 bridge calls in flight; 100,000 query rows; 1 MB text output per run; 20 figures per run; 1,000 rows and 50 columns per shown table.
- Copy, verbatim: "Loading Python (30 MB, once)…", "Python isn't available here: switched off on this server." / "…: this browser can't run it.", "Python was stopped: variables are gone.", "Python stopped: it ran out of memory.", "Output cut after 1 MB", "Showing 1,000 of N rows", preview line "**Preview.** Python runs in your browser. Tell us what you need" linking `https://github.com/SCAI-NGO/kumbukumbu/issues`.
- Every new shortcut goes into `web/src/shortcuts/registry.ts`: Shift+Enter (run, scope "Python editor"), Ctrl+M (Tab moves focus, scope "Python editor").
- Accessibility is an acceptance criterion (spec §3.3): buttons in tab order, one `aria-live="polite"` region per block, labelled output, figures with alt text, focus stays on Run/Stop.
- No HTML from Python is ever rendered; the page never forwards a URL, header or method from the Worker.
- Tests first for every task; `pnpm -C web test --run` and `dotnet test --solution Kumbu.slnx` stay green.

## Review Focus

- A block in a note of a **shared vault** (someone else's code): must run only on click and read only through the bridge; Task 11's probe asserts no request leaves the Worker.
- **Offline after one run:** the service worker must serve the Worker script and Pyodide files with the Python policy (Task 2), or nothing compiles; Task 11 runs a block offline.
- **German CSVs** (`;` and decimal comma) and **Latin-1 files**: `kumbu.csv` passes options through; a decoding error must surface as the pandas exception, not a hang (Task 5 test `csv_passes_options`).
- **A run that never ends or eats memory:** Stop must terminate within a second and the next Run start fresh; a Worker `error` event must become "Python stopped: it ran out of memory." (Task 6 tests).
- **Keep output twice in a row** and **Keep output after the note changed elsewhere:** the second replaces, never stacks; a stale version gives the app's conflict, not a lost write (Task 8 tests).

---

### Task 1: Server: switch, policy, wasm

**Files:**
- Modify: `src/Kumbu.Server/KumbuOptions.cs` (a `PythonOptions { bool Enabled = true }`, bound as `Kumbu:Python`, env `KUMBU_PYTHON`, as `PublishOptions`), `src/Kumbu.Server/Api/Security.cs` (`PythonWorkerPolicy`, `IsPythonWorker(PathString)`, chosen in the policy switch beside `IsKdfWorker`), `src/Kumbu.Server/Api/AccountApi.cs` (session view gains `bool PythonEnabled`), `Program.cs` (static files: `.wasm` → `application/wasm`; with the switch off, `/assets/pyodide-*` and `/assets/pythonWorker-*` answer 404), `web/src/api/schema.d.ts` (regenerate or add `pythonEnabled`)
- Test: `tests/Kumbu.Server.Tests/Api/PythonPolicyTests.cs`

**Interfaces:**
- Produces: `Security.PythonWorkerPolicy` (the Global Constraints string); `Security.IsPythonWorker(PathString)`: true for `/assets/pythonWorker-<x>.js` (one segment) and anything under `/assets/pyodide-<x>/`; session JSON `pythonEnabled: boolean`.

- [ ] **Step 1: Failing tests:** `Python_worker_script_gets_its_policy` (`/assets/pythonWorker-abc.js` → header equals `PythonWorkerPolicy`); `Pyodide_files_get_it` (`/assets/pyodide-314.0.8/pyodide.asm.wasm`, content type `application/wasm`); `Other_assets_keep_the_app_policy` (`/assets/index-abc.js`, `/assets/pythonWorker-a/b.js`, `/assets/x/pyodide-1/a.js`); `Switched_off_hides_the_files` (`Kumbu:Python:Enabled=false` → both 404); `Session_says_whether_python_is_on`.
- [ ] **Step 2:** `dotnet test --solution Kumbu.slnx --filter PythonPolicyTests` fails.
- [ ] **Step 3:** Implement; the XML doc comment of `ContentSecurityPolicy` names the third worker. Document the policy and the switch in `docs/security-architecture.md` (the headers row, beside `KdfWorkerPolicy`) and the switch in README's configuration list.
- [ ] **Step 4:** Tests pass; full `dotnet test --solution Kumbu.slnx` green.
- [ ] **Step 5:** Commit "Give the Python Worker a policy of its own and a switch".

### Task 2: Service worker keeps the Python policy

**Files:**
- Modify: `web/sw/policy.ts` (`pythonWorkerPolicy`, `isPythonWorker(path)` mirroring Task 1), `web/sw/kept.ts:42` (choose it), `web/sw/policy.test.ts` (equality with `Security.cs`, as the existing test reads it), `web/sw/shell.ts` (Pyodide files are not precached; a runtime cache `kumbu-pyodide-<version>` is served cache-first with the Python policy, old versions deleted on activate)
- Test: `web/sw/policy.test.ts`, `web/sw/kept.test.ts`

- [ ] **Step 1: Failing tests:** `the python policy equals the server's`; `isPythonWorker matches as the server does` (the same paths as Task 1's); `a kept pythonWorker answers with the python policy`; `pyodide files are not in the precache list`; `a pyodide file is kept on first fetch and served offline with the python policy`.
- [ ] **Step 2:** `pnpm -C web test --run sw/` fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit "Let the service worker serve Python's files under its policy".

### Task 3: Pyodide in the build

**Files:**
- Modify: `web/package.json` (`"pyodide": "314.0.8"` exact; `build` runs `node scripts/pyodide.mjs` after `vite build`), `pnpm-lock.yaml`, `THIRD-PARTY-NOTICES.md` (Pyodide MPL-2.0, CPython PSF, numpy, pandas, contourpy, kiwisolver BSD; matplotlib's licence; Pillow MIT-CMU; fonttools MIT; cycler, packaging, pyparsing, python-dateutil, pytz, six with theirs; CodeMirror MIT), `.gitignore` (`web/.pyodide-cache/`)
- Create: `web/scripts/pyodide.mjs`, `web/scripts/pyodide.test.mjs` (run by Vitest via `web/vite.config.ts`'s test include)

**Interfaces:**
- Produces: `dist/assets/pyodide-314.0.8/` holding `pyodide.mjs`, `pyodide.asm.mjs`, `pyodide.asm.wasm`, `python_stdlib.zip`, `pyodide-lock.json` and the 13 wheels; `dist/assets/pyodide-314.0.8/files.json`: `string[]` of the file names, read by Task 6. Exports for tests: `closure(lock, roots: string[]): string[]` (package names with dependencies) and `verify(bytes: Uint8Array, sha256: string): void` (throws "checksum mismatch for <file>").

- [ ] **Step 1: Failing tests:** `closure of numpy, pandas, matplotlib is the 13 packages` against a trimmed lock fixture (`contourpy cycler fonttools kiwisolver matplotlib numpy packaging pandas pillow pyparsing python-dateutil pytz six`); `verify throws on a wrong checksum`.
- [ ] **Step 2:** Fail.
- [ ] **Step 3:** Implement: copy the npm package's files; for each wheel of `closure(lock, ["numpy","pandas","matplotlib"])`, take it from `web/.pyodide-cache/` or fetch `https://cdn.jsdelivr.net/pyodide/v314.0.8/full/<file_name>`, `verify` against the lock's `sha256`, write; the lock file itself comes from the npm package, whose integrity the pnpm lockfile pins.
- [ ] **Step 4:** Tests pass; `pnpm -C web build` produces the folder (about 30 MB) and `files.json`.
- [ ] **Step 5:** Commit "Build Pyodide and its packages into the app, checked against its lock".

### Task 4: Column data from tables and query runs

**Files:**
- Create: `web/src/python/columns.ts`, `web/src/python/columns.test.ts`

**Interfaces:**
- Consumes: `parseTable` (`note/blocks/tableModel.ts`), `readSettings` (`tableSettings.ts`), `parseFormat`/`dateOf` (`columnFormats.ts`), `QueryRun` (`queries/contract.ts`).
- Produces: `type Column = { name: string; kind: "number" | "date" | "text" | "bool"; values: (number | string | boolean | null)[] }`; `type Frame = { columns: Column[]; index?: string }`; `tablesOf(markdown: string): { id: string | null; frame: Frame }[]` (tables of a note body in order, `id` the `^id` on the line after it); `frameOfRun(run: QueryRun): Frame` (view columns plus `file.path`, group and summary rows left out); dates as ISO strings with `kind: "date"`.

- [ ] **Step 1: Failing tests:** `a number column is numbers`; `percent is a fraction` (`12.5` with format percent → `0.125`, as ADR 0052 stores it: raw cell stays the fraction); `a date column is ISO dates`; `an empty cell is null`; `a table's block id is its id`; `two tables in order`; `a run's rows become columns with file.path`; `groups and summaries are left out`.
- [ ] **Step 2:** Fail. **Step 3:** Implement. **Step 4:** Pass.
- [ ] **Step 5:** Commit "Turn a note's tables and a query run into column data for Python".

### Task 5: The bridge

**Files:**
- Create: `web/src/python/bridge.ts`, `web/src/python/bridge.test.ts`, `web/src/python/protocol.ts` (message types shared with the Worker)

**Interfaces:**
- Consumes: Task 4; `readNote` (`api/notes.ts:313`), `fetchFile` (`api/notes.ts:535`), the query router's `Runner` (`queries/contract.ts`), `splitFrontmatter` (`note/properties.ts:103`).
- Produces (`protocol.ts`): `type Call = { id: number; call: "table" | "tables" | "note" | "query" | "file"; args: unknown }`; `type Answer = { id: number; ok: unknown } | { id: number; error: { kind: "NotFound" | "NotAllowed" | "TooLarge" | "QueryFailed" | "TypeError"; message: string } }`; `ToWorker` = `{ kind: "load"; files: Record<string, ArrayBuffer> } | { kind: "run"; code: string; notePath: string; frontmatter: unknown } | Answer`; `FromWorker` = `{ kind: "loaded" } | { kind: "out"; stream: "stdout" | "stderr"; text: string } | { kind: "table"; frame: Frame; total: number } | { kind: "value"; text: string } | { kind: "figure"; png: ArrayBuffer; alt: string } | { kind: "error"; traceback: string } | { kind: "done"; ms: number } | Call`.
- Produces (`bridge.ts`): `createBridge(deps: { readNote; fetchFile; run: Runner; notePath: string }): { answer(call: unknown): Promise<Answer>; cancel(): void }`. Validates: `call` one of five; `table` args `{ ref: number | string; note?: string }` (string ref matches `^\^[A-Za-z0-9-]+$`); `note`/`file` args `{ path: string }` up to 1,024 chars, absolute or relative to the note's folder, normalised, no `..` above the vault; `query` args `{ path; view?: string; args: Record<string, string | string[]> }` sent with `rows: 100000` (more total rows → `TooLarge`); a file over 50 MB → `TooLarge` before reading it whole; a ninth call in flight → `TypeError` "Too many calls at once". `cancel()` aborts calls in flight.

- [ ] **Step 1: Failing tests:** `an unknown call is refused`; `a path climbing out of the vault is refused`; `a relative path is the note's folder's`; `table by index and by block id`; `a missing block id is NotFound`; `query sends rows 100000 and the args`; `more than 100000 rows is TooLarge`; `a 51 MB file is TooLarge` (size from the answer's length header, body never read); `403 is NotAllowed, 404 NotFound`; `the ninth call in flight is refused`; `cancel aborts`.
- [ ] **Step 2:** Fail. **Step 3:** Implement. **Step 4:** Pass.
- [ ] **Step 5:** Commit "Answer Python's read calls with the app's readers, validated".

### Task 6: The Worker and the `kumbu` module

**Files:**
- Create: `web/src/python/pythonWorker.ts`, `web/src/python/kumbu.py` (imported with `?raw`), `web/src/python/session.ts`, `web/src/python/session.test.ts`
- Modify: `web/vite.config.ts` (the Worker's chunk named `pythonWorker-[hash].js`; `pyodide` excluded from the bundle: the Worker imports `/assets/pyodide-314.0.8/pyodide.mjs` at run time)

**Interfaces:**
- Consumes: `protocol.ts` (Task 5), `files.json` (Task 3).
- Produces (`pythonWorker.ts`): on `load`, replaces `self.fetch` with one answering only the handed files (404 otherwise), deletes nothing else, `loadPyodide({ indexURL: "/assets/pyodide-314.0.8/" })`, `loadPackage(["numpy","pandas","matplotlib"])`, installs `kumbu.py` as module `kumbu` and imports it into globals; on `run`, sets `kumbu.note_path`/`kumbu.frontmatter`, runs with `runPythonAsync`, streams `out` (cut after 1 MB with the copy), sends the last expression as `table` (DataFrame/Series) or `value` (`repr`), then every open figure as PNG at dpi 2× with alt text, at most 20, closes them, then `done`.
- Produces (`kumbu.py`): the module of spec §4: coroutines `table`, `tables`, `note`, `query`, `csv`, `file` (each posts a `Call` through a JS function the Worker exposes and awaits its `Answer`; frames become `DataFrame`s with `kind` `date` → `datetime64`), `show(df)`, exceptions `NotFound`, `NotAllowed`, `TooLarge`, `QueryFailed`; `query(**args)` converts `str`/`int`/`float`/`bool`/`date`/`datetime`/list per spec §4, else `TypeError`.
- Produces (`session.ts`): `pythonSession(notePath: string, deps: { worker(): Worker; files(): Promise<Record<string, ArrayBuffer>>; bridge: ReturnType<typeof createBridge> }): { run(code: string, frontmatter: unknown, on: (m: FromWorker) => void): Promise<"done" | "stopped" | "failed">; stop(): void; restart(): void; state(): "idle" | "loading" | "running"; dispose(): void }`; one per note per tab (`sessionFor(notePath)` in the same file, disposed when the note view unmounts); runs queued; `stop()` terminates and rejects queued runs with "stopped"; a Worker `error` event ends the run "failed" with "Python stopped: it ran out of memory."; `files()` reads `files.json` then each file, through the Cache API cache `kumbu-pyodide-314.0.8`.

- [ ] **Step 1: Failing tests** (`session.test.ts`, fake Worker): `the first run loads, then runs`; `a second run waits for the first`; `stop terminates and the next run loads again`; `a worker error ends the run as failed with the memory sentence`; `calls from the worker go to the bridge and back`; `dispose terminates`. (`kumbu.py` and the Worker are exercised for real only in Task 11.)
- [ ] **Step 2:** Fail. **Step 3:** Implement. **Step 4:** Pass; `pnpm -C web build` emits `pythonWorker-*.js`.
- [ ] **Step 5:** Commit "Run Python in a Worker with a read-only kumbu module".

### Task 7: The block in Read mode

**Files:**
- Create: `web/src/python/PythonBlock.tsx`, `web/src/python/PythonOutput.tsx`, `web/src/python/PythonBlock.test.tsx`, `web/src/note/MarkdownView.python.test.tsx`
- Modify: `web/src/note/MarkdownView.tsx` (`pre` at ~587: `fencedCode(node, "python")` or `"py"`, not `nested`, not `diagramsAsCode`/presentation, renders `PythonBlock` with code, block number among the note's python blocks, and the block's end offset), `web/src/api/session` typing (`pythonEnabled`)

**Interfaces:**
- Consumes: `sessionFor` (Task 6), `FromWorker` (Task 5).
- Produces: `PythonBlock({ code, notePath, number, end, canWrite })`; `PythonOutput({ items: OutputItem[] })` with `type OutputItem = { kind: "text"; stream: "stdout" | "stderr" | "value"; text: string } | { kind: "table"; frame: Frame; total: number } | { kind: "figure"; url: string; png: ArrayBuffer; alt: string } | { kind: "error"; traceback: string }`, exported for Task 8 and 9.

- [ ] **Step 1: Failing tests:** `shows Run, the preview line and its link`; `Run becomes Stop while running and back`; `the live region says Loading, Running, Finished in 0.8 s`; `a failure says Failed: ZeroDivisionError and shows the traceback`; `stderr is labelled`; `a table is a table with a caption and header cells`; `a table over 1,000 rows says Showing 1,000 of N rows`; `a figure is an img with its alt text from a blob URL`; `text with Markdown or HTML stays text`; `switched off shows code and the switched-off line`; `without WebAssembly shows the can't-run line`; `inside an embedded note it is plain code`; `focus stays on the Run/Stop button through a run`; `Restart appears after a run`; `Keep output only with write rights`.
- [ ] **Step 2:** Fail. **Step 3:** Implement with the app's tokens and button classes (`components/form`). **Step 4:** Pass.
- [ ] **Step 5:** Commit "Run a python block of a note from Read mode".

### Task 8: Keep output

**Files:**
- Create: `web/src/python/keepOutput.ts`, `web/src/python/keepOutput.test.ts`
- Modify: `web/src/python/PythonBlock.tsx` (Keep output and Clear)

**Interfaces:**
- Consumes: `OutputItem` (Task 7), `putFile` (`upload/putFile.ts:19`), the note write the table editor's Done uses in Read mode (the same mutation, at the note's version).
- Produces: `keptText(items: OutputItem[], figureNames: string[]): string` (the Markdown of spec §5.3: ` ```output ` with a fence longer than any backtick run inside, then tables, then figure links `![alt](name)`); `figureName(noteName: string, block: number, figure: number): string` (`Budget-output-1-1.png`); `replaceOutput(note: string, blockEnd: number, kept: string): string` (replaces an output block right after the block, with its tables and image links up to the first line that is none of these, else inserts after one blank line).

- [ ] **Step 1: Failing tests:** `text, tables and figures in that order`; `a fence longer than backticks in the output`; `table cells escape pipes and flatten line breaks`; `figure names`; `inserted after the block with a blank line`; `a second keep replaces the first`; `stops at the next paragraph`; `an empty output writes nothing`; `figures are saved before the note, the note at its version, a conflict as the app's`.
- [ ] **Step 2:** Fail. **Step 3:** Implement. **Step 4:** Pass.
- [ ] **Step 5:** Commit "Keep a python block's output in the note".

### Task 9: CodeMirror 6 editor and the python block editor

**Files:**
- Create: `web/src/editor/CodeEditor.tsx`, `web/src/editor/CodeEditor.test.tsx`, `web/src/python/PythonEditor.tsx`, `web/src/python/PythonEditor.test.tsx`
- Modify: `web/package.json` (the five `@codemirror/*` packages), `web/src/note/blocks/BlockOverlay.tsx` (`BlockKind` gains `"python"`, title "Python"), `web/src/note/blocks/blockAt.ts` (a fenced `python`/`py` block is a block, its range the code between the fences), `web/src/shortcuts/registry.ts` (Shift+Enter, Ctrl+M, scope "Python editor")

**Interfaces:**
- Produces: `CodeEditor({ value: string; onChange(next: string): void; language: "python"; label: string; onRun?(): void })`: theme from the app's CSS tokens, light and dark; `toggleTabFocusMode` on Ctrl+M; `onRun` on Shift+Enter; Esc not handled (the overlay's). `PythonEditor(props: BlockEditorProps)`: `CodeEditor` plus Task 7's bar and `PythonOutput`, no Keep output.

- [ ] **Step 1: Failing tests:** `CodeEditor shows the value and reports changes`; `its textbox has the label`; `Ctrl+M makes Tab leave the editor`; `Shift+Enter calls onRun`; `Esc reaches the overlay` (the leave question appears after a change); `the caret in a python block opens the Python editor`; `Done writes only the code between the fences`; `the editor runs the block and shows output without Keep output`.
- [ ] **Step 2:** Fail. **Step 3:** Implement. **Step 4:** Pass.
- [ ] **Step 5:** Commit "Edit python blocks in a CodeMirror editor".

### Task 10: The skill `write-data-science-query`

**Files:**
- Create: `src/Kumbu.Core/Skills/System/write-data-science-query/SKILL.md`
- Modify: `src/Kumbu.Core/Sh/Commands/Tour.cs:65` (names it), `tests/Kumbu.Core.Tests/Skills/SkillDirectoryTests.cs` and `tests/Kumbu.Core.Tests/Sh/SkillsCommandTests.cs` (the lists of system skills, in their order)

- [ ] **Step 1: Failing tests:** the lists in the two test files include `write-data-science-query` in alphabetical place; `skills cat write-data-science-query` starts with its front matter.
- [ ] **Step 2:** Fail.
- [ ] **Step 3:** Write the skill: front matter `name: write-data-science-query` and the description of spec §8; body the five points of spec §8 with four worked blocks (a table by block id with a plot; a query with parameters; a CSV with `sep=";", decimal=","`; an experiment that computes its results and shows them as a table to keep, e.g. comparing the code lengths of a bigram-based Huffman coding with plain Huffman over a few texts — the maintainer's own kind of use), every `kumbu` call with `await`, `kumbu.show`, the packages, and "Agents can't run it".
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit "Teach agents to write python blocks".

### Task 11: The probe in Chromium

**Files:**
- Create: `web/e2e/python/playwright.config.ts`, `web/e2e/python/python.browser.ts` (served by `web/e2e/shell/serve.ts`'s pattern: `web/dist` with the server's headers, policies copied from `web/sw/policy.ts`)
- Modify: `web/package.json` (`"test:python": "playwright test -c e2e/python/playwright.config.ts"`), `.github/workflows/ci.yml` (after `pnpm test:shell`: `pnpm test:python`, with a comment)

- [ ] **Step 1: Write the tests:** `runs pandas and matplotlib` (block `import pandas as pd; df = pd.DataFrame({"a":[1,2]}); df.plot(); df`: a table and one figure appear); `reads a table through the bridge` (a fake `/api/notes` answer with a table and `^t`); `no network from Python` (`import js; await js.fetch("https://example.org")` and `"/api/version"` give 404 answers from the replaced fetch, and the page's request log shows no request from the Worker); `no worker from Python` (`js.Worker.new("/assets/index.js")` raises); `no CSP violation on the page`; `stop ends a loop` (`while True: pass`, Stop within 1 s, next Run starts fresh); `runs offline after one run` (context set offline, reload, Run).
- [ ] **Step 2:** `pnpm -C web build && pnpm -C web test:python` passes (it can't fail first: it probes the built whole).
- [ ] **Step 3:** Commit "Probe Python in Chromium under the server's policies".

### Task 12: Docs and the release note

**Files:**
- Modify: `README.md` (the web app paragraph: Python in notes, a preview; the switch in the configuration list), `docs/security-architecture.md` (a row "Python in notes (Pyodide)": policy, bridge, what it can read, why nothing leaves; source files), `CONCEPTS.md` if it lists previews.
- Kumbu²: `/SWE/Kumbu/Versions/0.8.0.md`, under New: **Python in notes (preview)** with what it means for users and admins (`KUMBU_PYTHON`), on the day of the merge.

- [ ] **Step 1:** Write; `rg -n "pyodide|KUMBU_PYTHON" README.md docs/security-architecture.md` shows both.
- [ ] **Step 2:** Commit "Describe Python in notes".
