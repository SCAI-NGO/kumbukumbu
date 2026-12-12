# Library functions: Python for table formulas

- **Date:** 2026-12-12. **Status:** designed with the maintainer on 2026-12-12 (the scope, D1 and the UX review's findings, §11), then postponed by him the same day: not in 1.1.0, for 2.0.0 or later.
- **Decisions:** ADR [0172](../../adr/0172-table-formulas-call-pure-python-functions-from-the-vaults-own-library.md), ADR [0173](../../adr/0173-double-colon-is-kept-for-function-namespaces.md).
- **Builds on:** [Table formulas](2026-11-30-table-formulas-design.md) (ADR 0058, 0077), [Python in notes](2026-11-30-python-preview-design.md) (ADR 0059), [Python read mode](2026-12-06-python-read-mode-design.md), [Python session tools](2026-12-07-python-session-tools-design.md) (ADR 0108).

## 1. What and why

A table formula speaks the Bases language: arithmetic, `if`, the list methods. A rule beyond that (VAT by country, a working-time rule with breaks, an interest rate, a unit conversion) has nowhere to go, and copying it into every formula that needs it is how spreadsheets rot. Python already runs in the browser for a note's ` ```python ` blocks, sandboxed, with numpy, pandas and scipy. So:

**Each vault gets a `Library` folder. A function defined in it can be called from every table formula of the same vault**, `=vat(Net, "AT")`, as a built-in function is.

The maintainer weighed a bigger design on the same day (Root vaults that inherit through hierarchical groups, special vault kinds, organisation-wide function namespaces) and chose the smallest version that is useful at once and easy to follow: *"das ist die Ockhams-Razor-Lösung"*. **Sharing is copying:** a function from someone else's vault comes into yours as a copy. The bigger design is kept in the idea note *Library functions and Root vaults 2026-12-12* in the maintainer's Kumbu², to be built only once there is a real need; `Namespace::fn` is reserved now so it can come without breaking a formula (§5.3, ADR 0173).

## 2. Scope

- **In:** the `Library` folder of a vault and its notes (§4); calling their functions from table formulas and summaries of the same vault (§5); values across the boundary (§6); running them in a Python of their own without the `kumbu` bridge, cached, batched and bounded (§7); computing in Read mode, the table editor, Write mode, chart blocks and Copy table (§8); `::` reserved in both engines (§5.3); the Library folder in the tree and a Library note's function list (§9); `help --code` and the tour for agents (§10).
- **Out:** functions from another vault, Root vaults, inheritance, namespaces (the idea note); Library functions in Bases queries (`formulas:` of a base: queries also run on the server, which has no Python for them, §3 D9); keyword arguments; completion of Library names in the table editor (§13, the first thing to add later); agents running functions (they read the written values, as for every formula).

## 3. Decisions and their reasons

| # | Decision | Reason |
|---|---|---|
| D1 | **A Library is the notes directly in `/<vault>/Library/`, each a Python module made of its ` ```python ` blocks** (§4). Not `.py` files. | The web app edits notes, with the Python block editor (CodeMirror, ADR 0059), and has no editor for a `.py` file: outside a skill's folder it is a file to download. A note also holds what a spreadsheet's function never has, its explanation and examples, beside the code; it is versioned, diffable, readable by agents and synced to Obsidian like every note. And the blocks can be run in the note as a notebook, so a function is tried where it is written (§4.3). The maintainer chose notes over `.py` files on 2026-12-12. |
| D2 | **Same vault only.** A formula sees the functions of its own vault's Library; nothing from another vault runs. | The maintainer's cut. A function from a shared vault would be someone else's code running in your browser with your tables; copying makes taking it a deliberate act, and the copy can't change under you. |
| D3 | **Functions are pure:** they get the values of their arguments and give back a value. No `kumbu` bridge, no network, no file of the vault, no state that a result may depend on. | Purity is what makes D4 safe and D6 correct: a function that can read nothing but its arguments can't leak what the reader can see, only compute a cell's value from values already in the note. |
| D4 | **Library functions run when a note is shown**, as every formula does, without a Run button. | Table formulas compute in Read mode (ADR 0058 §4), so a table edited elsewhere shows correct values. Python blocks wait for Run because they read the reader's data through the bridge (ADR 0059); a Library function reads nothing (D3), runs in the same Worker sandbox with no way to connect, and is bounded in time (§7.4). The worst a hostile writer of a shared vault's Library can do is burn its time limit or compute a wrong number, which a hostile writer of the table itself can already do. |
| D5 | **One Python per vault for its Library, apart from the note's blocks' Python**, started on the first call, ended when the vault's Library changes or the vault is left. | A block's session has the bridge and the user's variables; a Library call must have neither (D3). One per vault, not per note, so moving between notes of a vault doesn't load Pyodide again. |
| D6 | **Results are cached by the Library's hash, the function and its arguments.** | Pure functions give the same value for the same arguments (D3), so a table of 1,000 rows rendered again calls nothing; it is what makes running in Read mode affordable. |
| D7 | **The engine stays synchronous.** A formula that needs a Library result not cached yet is *pending*; the calls a pass needs are sent as one batch, and the pass runs again when they are answered (§7.2). | `computeTables` is called from a remark plugin and from the editors synchronously, and the evaluator is shared with the server's conformance suite. A batch per pass keeps the round trips to the Worker few. |
| D8 | **A value that couldn't be computed is never written.** A cell whose formula waits on a Library call that is pending, timed out or can't run (Python switched off, not loaded) is *unavailable*: shown as its written value, marked, and left as it is by every write. A function that *raised* is an error value, as any formula's error. | ADR 0058 writes an error as an empty cell. A slow phone or a server with Python off must not empty a column that a faster device computed. |
| D9 | **Only table formulas and summaries call Library functions, only in the browser.** A base's formulas don't. | Bases also run on the server (`sh query`, MCP), which has no Python for user code but the import filters' runner, switched off by default (ADR 0087). Tables are computed only in the browser (ADR 0058), and agents read the values written. |
| D10 | **A built-in function wins over a Library function of the same name**, and the Library note says the function is hidden. | A formula that works today must not change its meaning because someone added a Library note. |
| D11 | **`Namespace::name(…)` is a syntax error with its own message in both engines** (ADR 0173). | The deferred design calls another vault's function as `SWE_Backend::fn`. Reserving `::` now means no formula written in the meantime can mean something else by it. |

## 4. The Library

### 4.1 Where

`/<vault>/Library/`, at the vault's top level, as `Templates` and `Prompts` are. Only the notes directly in it are Library modules; its subfolders and their notes are not (a place for drafts, or old versions), and a file that isn't a note (a `.py` an agent wrote, a CSV) is ignored. *Why flat:* one level is the whole rule; a module name is the note's name, without paths to resolve.

### 4.2 A module

A Library note is a module named after the note: its name lower-cased, every run of characters that can't stand in a Python name replaced by `_`, and a leading digit prefixed with `_` (`Tax rules.md` → `tax_rules`, `2026 rates.md` → `_2026_rates`). Two notes giving the same module name are a Library problem (§4.5).

Its code is its ` ```python ` (or ` ```py `) blocks, in note order, joined with blank lines so a traceback's line numbers can be mapped back to the block and its line in the note. Kept output (` ```output ` and the kept tables, ADR 0059 §5.3) and every other block are not code. The note's front matter and text are documentation, for people and agents.

A module may import another module of the same Library by its name (`from finance import net`), and the packages of the note's Python (numpy, pandas, scipy, loaded when imported, ADR 0108). A module of another vault doesn't exist for it (D2).

### 4.3 Which functions a formula sees

Every top-level `def name(` of a module, at the start of a line, whose name doesn't start with `_`. A Python name of ASCII letters, digits and `_` only. `async def` is not one (a formula can't wait).

The page finds them by reading the blocks, without Python: a line `def name(`, at column 0, inside a ` ```python ` block. *Why without Python:* the engine must know synchronously whether `vat` is a Library function or an unknown name (§5.1), before Pyodide has loaded or even when Python is off. Python checks on loading the module that each name found is a function; a name that isn't (a `def` inside an `if`, shadowed later by an assignment) is a Library problem.

**Trying it where it is written.** The blocks of a Library note run like any note's blocks, with Run, in the note's own Python with the bridge (ADR 0059): a test at the end of the module, under `if __name__ == "__main__":`, runs there and not when a formula loads the module, where `__name__` is the module's name. This is the notebook way to check a function, and needs nothing new.

### 4.4 Library state

The page keeps, per vault, the Library as read: the notes directly in `Library/`, their module names, code, functions found, and a hash over all of it (`libraryHash`). It is read when a note's formulas call a name that isn't built in and the vault's tree has a `Library` folder, and read again when a note in it changes (the tree's version, live updates as for every note). Offline, from the kept copy as every note.

### 4.5 Library problems

What makes a function uncallable is a problem of the Library, shown on the Library note (§9.2) and in every cell whose formula calls the function it concerns:

- two Library notes with the same module name;
- the same function name in two modules (`vat is defined in Finance and in Tax rules`);
- a function name of a built-in (`vat` is fine, `max` is hidden: "max is a built-in function; this one can't be called from a formula", D10). Cells calling `max` get the built-in, without a mark;
- on loading (§7.1): a syntax error, an exception while the module runs, a name found that isn't a function.

## 5. Calling from a formula

### 5.1 Names

A call `name(args…)` in a table formula or a summary formula of a note in the vault resolves:

1. a built-in function (ADR 0040's list) as before;
2. else a function of the vault's Library (§4.3);
3. else, as before, "Cannot find function name", which now adds, where the vault has a Library, "in this vault's Library".

Methods (`Net.vat()`) are not Library functions: a method belongs to a value's type.

### 5.2 Arguments

Positional only, any number; Python checks the count, and a wrong one is the function's error (§6.3). A lambda is not an argument a Library function can take ("Library functions take values, not lambdas"); compute the list first (`values.map(…)`) and pass it.

### 5.3 `::` is reserved

Both parsers recognise `::` where it stands. `name::name(…)` (and `::` anywhere else) is a syntax error: *"'::' is kept for functions from other vaults, which aren't there yet: copy the function into this vault's Library."* In both engines (the server's `ExpressionParser` and eidolon-core's parser), with a conformance case (ADR 0173). Today `::` is a syntax error already, without a message of its own; no formula changes meaning.

## 6. Values across the boundary

### 6.1 In

| Formula value | Python |
|---|---|
| number | `int` where whole and within ±2^53, else `float` |
| text | `str` |
| boolean | `bool` |
| null | `None` |
| date | `datetime.date`, or `datetime.datetime` where it has a time |
| list | `list` of the above |
| object (a row, `tables.x.summary`) | `dict` with `str` keys |
| duration, link, file, regex, an error | not passed: the cell's value is an error ("vat can't take a link"); an error argument is the error, as for built-ins |

### 6.2 Out

| Python | Formula value |
|---|---|
| `bool` | boolean (before `int`, as `bool` is one) |
| `int`, `float`, numpy's scalars (`.item()`), `decimal.Decimal` | number; NaN and infinity are an error ("vat gave NaN") |
| `str` | text, at most 100,000 characters |
| `None` | null |
| `datetime.date`, `datetime.datetime` (naive or aware, written as the formula engine's local time) | date |
| `list`, `tuple` | list, at most 10,000 items, of these values |
| `dict` with `str` keys | object |
| anything else | an error: "vat gave a set" |

A result counts towards the note's engine budget (ADR 0058 §4) as a value the engine made.

### 6.3 Errors

An exception in the function is the cell's error value: the function's name, the exception's type and message, and where it was raised in the Library note (`vat: KeyError: 'DE' (Finance, block 2, line 7)`). The traceback in full is shown under the table editor's grid while the cell has the focus, mapped to the note's blocks; Read mode's title on `⚠` has the one line.

## 7. Running

### 7.1 The Library's Python

The page starts it as it starts a note's Python (the same Worker script, its policy and every fence of ADR 0059 §7: no network, no storage, no channels, checked files), with one difference: **the page answers no bridge call from it**, not `table`, `note`, `query`, `file`; only `package` (lazy packages, ADR 0108). The `kumbu` module is not imported for it.

On start it gets the Library's modules as source, keyed by module name, and installs them as modules that `import` finds (a meta path finder over that map, so no file system is involved), each run once on its first import with `__name__` its module name. A module that fails on import fails each function of it with the exception, as a Library problem.

It is ended and started again (not reused) when `libraryHash` changes, so an old version of a function can't survive in a module's state; and ended after five minutes without a call, or when the person leaves the vault.

### 7.2 A pass and its batch

`computeTables` (§8) runs the engine as before, with the Library as a *port* (§12, WS1). A call of a Library function:

- with a cached result for `(libraryHash, function, arguments)` gives it;
- else gives *unavailable* (D8) and adds the call to the pass's batch.

Unavailable spreads as an error does: a formula that uses it, or a row's formula that uses that cell (`prev.Balance`), is unavailable too, and a summary over a column holding one is. After the pass, the batch (each distinct call once) goes to the Library's Python in one message; when it is answered, the results go into the cache and the pass runs again. A pass that needs no new call is the last. At most **16 passes** per computation (a chain of Library calls each depending on the one before, `prev` across rows, needs a pass per link); what is still unavailable then stays unavailable ("more than 16 rounds of Library calls").

The cache is per vault, at most 50,000 results, the oldest dropped first; it ends with the Library's Python.

### 7.3 The call

`{ id, calls: [{ fn, module, args }] }` to the Worker, `{ id, results: [{ value } | { error, traceback }] }` back. Arguments and results go as JSON with a type tag for dates (`{"$date": "2026-12-12"}`, `{"$datetime": "…"}`) and nothing else outside JSON. The Worker converts per §6, calls each function in turn and catches each exception; the page checks the answer's shape and bounds (§6.2) again, as it checks every Worker message (ADR 0059 §7.2), and drops what nobody sees from text (the same rule as a block's output).

### 7.4 Bounds

- **Time:** a batch has 5 s in Read mode, chart blocks and Copy table, 30 s in the table editor and Write mode, measured from its sending, Pyodide's loading not counted (the first start says "Loading Python…" instead). A batch past it ends the Library's Python (Pyodide can't stop a running function without `SharedArrayBuffer`); its calls are unavailable with "Library functions took longer than 5 s", the next pass starts a fresh Python. *Why a limit in the editor too, where ADR 0058 has none:* there the engine counts its steps, which a Python loop doesn't, and a `while True` must not hang the editor. Since a timed-out cell is unavailable, not an error, nothing is emptied (D8).
- **Size:** at most 10,000 distinct calls per batch (the rest unavailable, "more than 10,000 Library calls"), at most 10 MB of arguments per batch, results as §6.2.
- **Memory:** a Worker that runs out of memory ends as a block's does; its calls are unavailable with "Library functions ran out of memory".

### 7.5 Switched off

With `KUMBU_PYTHON=false` nothing runs: every Library call is unavailable, "Python is switched off on this server", and the values written stay. The Library note says so too.

## 8. Where it computes

Each place that computes a note's tables today gets the port and settles the same way:

| Place | Today | With Library calls |
|---|---|---|
| Read mode (`remarkTableFormats.ts`) | computes on render, keeps the last four | renders with what is cached; a cell that is unavailable shows its **written value**, set in a muted colour with a small `…`, titled "Computing with Python…" (or why not); when a batch is answered the note renders again. |
| Chart blocks (`chartBlock.ts`) | computes on render | as Read mode; the chart draws written values until computed. |
| Copy table (`readActions.ts`) | computes on copy | copies what is computed; unavailable cells as written. |
| Table editor (`TableEditor.tsx`) | computes as you type | cells show `…` while pending. **Done** waits for pending calls (the button says "Computing…", Cancel still cancels) up to the 30 s bound, then writes; unavailable cells keep their written text (D8). |
| Write mode (`recalculate.ts`) | on leaving a cell and before the last save | on leaving a cell, writes the values computed and asks for the rest; when they come, writes them only if the text hasn't changed since (else computes again), as one step of Undo. Before the last save it waits up to the bound, saying "Computing…" in the save status. |

## 9. In the app

### 9.1 The folder

`Library` joins the special folders at the vault's top (ADR 0145: Calendar, Board, Templates, Prompts), in that group's order after Prompts, folded with them, and shown to writers before anyone makes it, as Prompts is (reserved). Its icon is a book with `ƒ`.

Opened while empty, it explains in two sentences what it is and offers **New Library note**, which makes `Library/Functions.md` (or the next free name) from a starter: a heading, a sentence of explanation, a block

````markdown
```python
def gross(net, rate=0.2):
    """Net plus VAT at the rate (20 % by default)."""
    return round(net * (1 + rate), 2)
```
````

and a line showing it used: `=gross(Net)`. *Why a starter:* the rule of §4.3 is shown in working form rather than explained.

### 9.2 A Library note

Above a Library note's text, in Read mode, a strip: **"Library: functions for this vault's table formulas"**, then each callable function with its signature and the first line of its docstring (`gross(net, rate=0.2): Net plus VAT at the rate`), the signature read from the `def` line as written. Below them, the Library's problems that concern this note (§4.5), each a line with `⚠`. The strip comes from the page's reading (§4.3) at once; the problems found only on loading (§4.5's last item) appear when the Library's Python has loaded, which the strip starts in the background once the note is shown.

### 9.3 In formulas

A Library function's error and the unavailable mark are as §6.3 and §8. The table editor's hint under the grid, while a formula cell calling Library functions has the focus, names them with their notes: "Uses gross() from Library/Functions".

## 10. Agents

Agents don't run Library functions (D9): they write Library notes, use the functions in formulas, and read the values a person's device wrote. `help --code` (`CodeGuide.cs`) gains a section on the Library (§4, §5, the purity rule, `::` reserved, values written by the person's device), and the tour one line. The system skill `write-data-science-query` names the Library as the place for a function more than one table needs.

## 11. UX review

Reviewed against the table formulas' and Python's existing surfaces, before this spec, on 2026-12-12. Findings with their resolution, each discussed with the maintainer on 2026-12-12 and accepted as recommended.

- **U1 Writing a function must not need a tool outside Kumbu².** With `.py` files it would (the web app can't edit one). Decided by the maintainer, 2026-12-12: Library notes with Python blocks (D1).
- **U2 A function must be tried before a table depends on it.** Accepted: the blocks run as a notebook in their note, tests under `if __name__ == "__main__":` (§4.3); the starter shows the shape (§9.1).
- **U3 A cell computed by Python must not look identical to a plain value while it is pending or failed.** Accepted: the written value, muted, with `…` and a title (§8); not an empty cell or a spinner, which would hide the last good value and jump the layout.
- **U4 The first use loads 30 MB once (Pyodide, then cached).** Accepted: "Loading Python…" in place of the `…` title the first time; no confirmation, since it happens once per device and nothing runs that reads data.
- **U5 Where does a function come from?** A formula `=gross(Net)` doesn't say. Accepted: the editor's hint names the note (§9.3); the Library note lists what it gives (§9.2).
- **U6 A name clash must be visible where it bites.** Accepted: in the cells that call it and on the Library note (§4.5); a built-in wins silently in the formula (D10) but never silently on the Library note.
- **U7 Empty Library folder.** Accepted: the explanation and **New Library note** (§9.1), as the Prompts folder's empty state does.
- **U8 A shared vault's member writes a Library that runs on my device when I open a note.** Accepted: no warning, as a table's formulas get none: the function can read nothing and connect nowhere (D3, D4). The Library note's history (`blame`) shows who wrote what.
- **U9 Mobile.** The strip (§9.2) wraps; the editor's traceback scrolls inside the hint area, at most 40 % of the screen high, as the variables panel does.
- **U10 Completion of Library names in the table editor's formula cell.** Useful, but the editor has no completion yet at all. Accepted: not in this version (§13).

## 12. Work streams

Four streams, each in its own files, built in parallel against the interfaces below. WS3 builds against fakes of WS1's and WS2's interfaces and is wired up last.

### WS1 Language (eidolon-core and the server's parser)

- The port, in `packages/eidolon-core/src/query/evaluator.ts`:

  ```ts
  export type ExternalFunctions = {
    /** Whether `name` is a function this computation may call (never a built-in's name). */
    has(name: string): boolean;
    /** The result, or `unavailable(reason)` until it is known. */
    call(name: string, args: readonly Value[]): Value;
  };
  ```

  passed to the `Evaluator` (constructor option), consulted in `call()` after the built-ins (D10, §5.1), and in the check that warns of an unknown function.
- *Unavailable* as a value: an error value with `unavailable: true` (`unavailable(reason)` in `value.ts`), which every operation spreads as it spreads an error, so nothing else in the engine needs a new case. Lambdas refused as arguments (§5.2).
- `::` (§5.3) in the TS parser and in `src/Kumbu.Core/Queries/ExpressionParser.cs`, with a conformance case under `tests/query-conformance/`.
- Tests: Vitest in eidolon-core (a port call, its order after built-ins, unavailable through arithmetic, `prev`, summaries and `if`), xUnit and the conformance case for `::`.

### WS2 The Library's Python (`web/src/python/library/`)

- `readLibrary(vault)`: the notes directly in `Library/`, module names, code with its line map, functions found with signatures and first docstring lines, problems found without Python, `libraryHash` (§4).
- `LibrarySession`: the Worker without the bridge (§7.1), the module finder in the Worker's Python (a small `_library.py` beside `kumbu.py`), the call protocol and conversions (§6, §7.3), bounds and restarts (§7.4), the switch (§7.5), and the cache (§7.2). Its port for WS3:

  ```ts
  export type LibraryPort = ExternalFunctions & {
    /** Sends the calls collected since the last flush; resolves when they are answered, unavailable or timed out. */
    flush(bound: "read" | "edit"): Promise<void>;
    readonly pending: boolean;
  };
  export function libraryPort(vault: string): LibraryPort | null; // null where the vault has no Library
  ```
- Tests: Vitest with a fake Worker (protocol, shapes and bounds checked by the page, the cache, restart on a new hash, the timeout); the browser suite (`pnpm test:python`, real Pyodide): a call with each type of §6, an import between modules, the `__main__` guard, a module's syntax error as a problem, a `while True` ended by the bound, no `kumbu`, `js.fetch` and storage refused as for blocks.

### WS3 Computing with the Library (`web/src/note/blocks/`)

- `computeTables` and `computeNote` take an optional `LibraryPort`; a `settle(…)` helper runs passes and flushes until done or 16 passes (§7.2).
- The five places of §8, each as the table says; the unavailable cell's look in Read mode, the chart and the editor; Done and the save waiting; the traceback in the editor's hint (§6.3).
- Tests: Vitest with a fake port (passes and their bound, unavailable never written, Write mode's catch-up only on unchanged text, Done waits and then writes, Read mode renders again on an answer).

### WS4 The app and the docs

- The Library special folder: `TreeDrawer.tsx` (reserved, order, icon), its empty state and **New Library note** with the starter (§9.1).
- The Library note's strip (§9.2), reading WS2's `readLibrary` (built against its type first).
- Strings in every locale of `web/src/i18n/locales/`.
- `CodeGuide.cs`, `Tour.cs`, the skill `write-data-science-query`, `README.md`'s section on formulas and Python.
- Tests: Vitest for the folder (reserved, order, empty state, the starter's name), the strip (functions, docstring line, problems); a server test that `help --code` has the section.

### Order and who waits on whom

WS1, WS2 and WS4 start together. WS3 starts with fakes on the same day and is wired to the real port when WS1 and WS2 are merged. The security audit before the release covers §7 (the Worker without the bridge, the call protocol, D4).

## 13. If the time runs short

*Written for a 1.1.0 build; kept for whichever release takes it up.*

In this order, each leaves a working feature:

1. The traceback in the editor's hint (§6.3): the one line in the cell's error is enough.
2. The Library note's strip (§9.2): the functions are still callable; problems show in the cells.
3. **New Library note** and the starter (§9.1): the folder can be made by hand.
4. Waiting on Done and on the save (§8): they write what is computed; the rest catches up at the next edit.

Not to cut: D3's purity and the bridge-less Worker (§7.1), D8 (never write an unavailable value), the bounds (§7.4), `::` (§5.3).

Later, when asked for: completion of Library names (U10); Library functions in Bases queries, which needs Python on the server; functions from other vaults (the idea note).

## 14. Tests

Test-first per stream, as §12 lists them. Then a hand test on the phone and the laptop, added to the block editors' test list: write a Library note with the starter, try it with Run, use it in a table, open the note on a second device (first load), make the function raise, make it loop, rename it to a built-in's name, switch Python off on staging.
