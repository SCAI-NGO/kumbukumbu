# Python blocks in Read mode: folded code, the output as the block's, Run all

Part of taking Python in notes from preview to 1.0.0 (preview spec: `2026-11-30-python-preview-design.md`). It changes how a block reads in Read mode, not what it can do.

## 1. Scope

- **In:** the code folded in Read mode, open or folded remembered per block (§2); a kept output framed under its block, with the time of the run that made it (§3); Run all Python blocks in the note's bar and menu (§4); `kumbu.use`, a `.py` file of the vault as a module (§5).
- **Out:** Write mode and the block editor (unchanged); folding the output; a Run all that goes on past a failing block.

## 2. Folded code

In Read mode a block's code is folded to one line, a button "Code · 12 lines" (`aria-expanded`, `aria-controls` on the code) between the bar and the code; the bar (Run, Restart) and the output stay. A press opens or folds it.

| Decision | Why |
| --- | --- |
| Folded by default. | A note with Python reads as its prose and its results; the code is for the person who wants to look. |
| The bar and the output don't fold. | Run must stay reachable, and the output is what the note says (the maintainer's request). |
| Open or folded is kept per block **on this device** (`useDeviceState`, key `python:<note path>#<block number>`), as a query's sort and groups are; nothing for a discreet vault. | The maintainer allowed a marker in the Markdown. Kept there, every fold would be a write: a new version, a conflict with an open editor, noise in the history and in agents' diffs, and readers without write rights couldn't fold at all. Keep output became a deliberate write for the same reason (preview spec §2). The cost: the choice doesn't travel between devices. |
| The key counts blocks from 1 in reading order, as Keep output's file names do. | One numbering; a block inserted above shifts the choices below it, which a fold can live with. |

## 3. The output as the block's

What Keep output wrote, from its ` ```output ` fence through `<!-- end of output -->` with the tables and figure links between (the span `replaceOutput` takes, preview spec §5.3), is framed under the block in Read mode: the block's bottom corners square, the frame's border continuing it, headed "Kept output · ran 6 Dec 2026, 23:05". A fence without its marker is framed alone, as a second keep would take it alone; what the person wrote past it never is.

- The marker now names the run's time: `<!-- end of output, ran 2026-12-06T23:05:41Z -->`, UTC to the second (ADR 0079). A marker without it, from before, still ends the output and reads as "Kept output" without a time.
- The marker itself is no longer shown. The preview spec said a comment is hidden in Read mode; Read mode in fact shows raw HTML as text, so the marker showed (the maintainer's screenshot). The plugin (`remarkPythonOutput`) runs before the wiki links, which turn raw HTML into text, and drops it.
- Live output under the bar says when its run ended ("Ran 6 Dec 2026, 23:05"), next to Keep output and Clear; Keep output writes that time.
- Inside an embedded note or a presentation, where the block shows as plain code, its kept output joins it the same way.

## 4. Run all

**Run all Python blocks** (`note.run-python`, a fast-forward icon) is in the note's bar, first of its actions, and in the note's menu, while the note shows blocks that can run in Read mode. It runs them in order, each once the one before has ended, through each block's own bar, so every block shows its run as if Run were pressed. It stops at the first block that fails, is stopped, or was already running; it goes once at a time, dimmed while it goes.

| Decision | Why |
| --- | --- |
| Stop at the first failure. | The blocks share one Python (preview spec §5.1): those after a failing block usually need its variables, and would only fail after it. Jupyter's Run all stops there too. |
| Through each block's bar, not a run of its own. | The output, the live region, Keep output and the time stay each block's; nothing new to keep in step. |
| Read mode only. | The blocks register where they show their bar; in Write mode the block editor runs one block. |

## 5. `kumbu.use`: a .py file of the vault as a module

`helpers = await kumbu.use("lib/helpers.py")` reads a `.py` file of the vault (a relative path from the note's folder, as everywhere in `kumbu`), runs it as a module named after the file (or `name=`), puts it in `sys.modules` and returns it; `import helpers` then finds it in this block and the note's later ones. A later `use` reads the file again, so a change to it counts. The module gets `kumbu` as a global; a failure inside it shows its lines under `<vault lib/helpers.py>`.

| Decision | Why |
| --- | --- |
| An explicit `await kumbu.use(...)`, no import hook. | `import` is synchronous and every read through the bridge is a coroutine; a hook would need the file before the import asks for it. One line per helper file is honest about the read. |
| Through `kumbu.file`, no new bridge call. | The same rights, the same 50 MB bound, nothing new for the page to validate: the security model of §7 of the preview spec is unchanged. |
| It replaces only modules it made: a file named `json.py` or `pandas.py` needs `name=`. | Replacing a module already loaded would change what every block's `import` gives, quietly. |
| Not cached. | The file is a note's neighbour that the person edits; reading it again on each `use` is what they expect, and it is small. |

## 6. Tests

Vitest: the marker's time written and read, old and new markers replaced (`keepOutput.test.ts`); the framing, the marker hidden, a fence alone, the person's paragraph left (`remarkPythonOutput.test.ts`, `MarkdownView.python.test.tsx`); folding and its device state, Run all through the bar, the run's time (`PythonBlock.test.tsx`); order, stop on failure, once at a time, two panes (`runAll.test.ts`). Playwright (`pnpm test:python`): `kumbu.use` loads a module that `import` finds, shows a failure's line in the file, and refuses to replace `json`.
