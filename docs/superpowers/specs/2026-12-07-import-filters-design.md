# Import filters: Python between the fetch and the file

- **Date:** 2026-12-07
- **Decided by:** the maintainer, with Claude (thread "Add Python import filters for curl data"; brief: the Kumbu² note *Python filters for sh curl 2026-12-02*)
- **ADR:** [0087](../../adr/0087-import-filters-run-in-pyodide-on-the-server.md)
- **Builds on:** named sources and curl (`2026-11-30-named-sources-and-curl-design.md`, ADR 0060), Python in notes (`2026-11-30-python-preview-design.md`, ADR 0059), Update from source (PR 544, ADR 0085)

## 1. Why

`curl` brings data into the vault without it passing through the model. Many sources bring far more than anyone needs. The case that started this: an engineering team pulls the last 24 hours of one machine's temperatures, about 100,000 rows. For hours the value sits between 689 and 693 °C, then it drops to 550 °C when an engine fails. The plateau is noise; the drop is the story. A filter cuts the data down **on the way in**, before it lands in a file or a table, and the model still never sees the bytes.

The same filters apply to files already in the vault: a CSV an agent fetched yesterday, or one someone uploaded, is thinned the same way.

## 2. Scope

- **In:** a filter is a `.py` file in the vault whose docstring opens with a header that says what it does and when to use it (§4); filters ship with the server for the common cases (§6); `curl … --filter <name> --arg k=v` and a source note's `filter:` (§5.1); `filter ls`, `filter inspect` and `filter run` on a file in the vault (§5.2); "Update from source" runs its source's filter (§5.3); the sandbox on the server (§7); `KUMBU_FILTERS` (§7.4); a filter picker in the web app's source dialog (§5.4).
- **Out, for now:** chains (`--filter a --filter b`: write one filter that does both); filters that read anything but their input (other notes, queries, the network); packages beyond numpy, pandas and scipy; binary input or output; running filters in the browser (the note's Python blocks keep their own engine, ADR 0059, and a filter can be tried there by reading the file with `kumbu.csv`).

## 3. Decisions and their reasons

| # | Decision | Reason |
|---|---|---|
| 1 | **Filters run on the server, in Pyodide under Deno: one process per run**, with no permission but reading Pyodide's files, no environment, a time and memory limit (§7). | The maintainer's choice (2026-12-07) over CPython for WASI in-process (Wasmtime) and over running filters only in the browser. An agent's `curl` runs on the server, so a browser-only filter couldn't thin data on the way in; WASI CPython has no numpy or pandas, so filters would differ from the note's Python. Pyodide is the engine the note's blocks already use, at the same pinned version, so a filter tried in a block behaves the same in `curl`. |
| 2 | **A filter is a `.py` file in the vault**, found by its header, not a note. | Note first in spirit: versioned, diffable, readable and writable by agents and people. A `.py` file is what Python people expect, opens in any editor and is imported by `kumbu.use` in a block, so a filter can be tried there. |
| 3 | **Skill-like discovery: the module docstring opens with a YAML header** (`type: filter`, `description`, `params`) (§4.1). | The maintainer: agents and people pick a filter by reading what it is, what it does and when to use it, as with skills. The header is Python's own place for documentation, so the file stays a plain module. |
| 4 | **Parameters take the queries' schema** (ADR 0026), given as `--arg name=value`. | One schema across queries, sources and filters; the server checks and types the values before Python sees them, so a filter gets `float` where it asked for a number. `--arg` (the brief's word) and not `--param`, so a source's parameters and its filter's never mix on one command line. |
| 5 | **The contract is Unix-shaped**: the input on `sys.stdin`, the output on `sys.stdout`, the parameters in `params`. | Every agent knows it; `pd.read_csv(sys.stdin)` and `df.to_csv(sys.stdout)` are one line each. |
| 6 | **Library: numpy, pandas and scipy**, which Pyodide 314.0.8 ships. Our own LTTB in numpy. | The maintainer asked for a library for this filtering. tsdownsample, lttb, ruptures, stumpy and adtk aren't built for Pyodide (native code; checked in its `pyodide-lock.json`); scipy brings `signal.find_peaks` and `savgol_filter`, pandas rolling windows, and LTTB is 30 lines of numpy. |
| 7 | **Built-in filters are named; a vault filter of the same name is reached only by its path.** | The bare name means the same thing in every vault, so a shared vault can't swap `deadband` for something else under an agent that trusts the name. |
| 8 | **A filter another user wrote runs with a mark, without a confirmation.** | A source's confirmation guards the runner's keys and the URL they go to (ADR 0060). A filter reaches no network and nothing of the vault but its input, so the worst it can do is write wrong data where the runner may write anyway. The mark tells the agent whose code it ran. |
| 9 | **With a target, a failing filter's message never quotes the data**: the exception's type and the filter's line, not its message. | `-o` promises the data never passes through the model (named sources spec §5); `ValueError: could not convert string to float: '…'` quotes it. Printed output goes through the model anyway, so there the traceback is whole. |
| 10 | **`KUMBU_FILTERS` is off by default.** | Running people's code on the server is the operator's call, as reaching out to the web is (`KUMBU_CURL`). |
| 11 | **Text in, text out, at most 15 MB each.** | The limit of a file an agent writes and of `curl`'s body; filters thin data, they don't make it. Binary data has no use case yet. |

## 4. A filter

### 4.1 The header

```python
"""
---
type: filter
description: >
  Keeps the rows where a value moved more than a band since the last row kept, and drops the plateaus in
  between. Use it for sensor series that sit still for hours and matter when they change.
params:
  column: { type: text, required: true, description: "The column of values" }
  band: { type: number, default: 1, description: "How far a value must move to be kept" }
input: csv
output: csv
---
Longer prose for people: how it works, an example. `filter inspect` shows it.
"""
import sys
import pandas as pd

df = pd.read_csv(sys.stdin)
...
df.to_csv(sys.stdout, index=False)
```

- The file's first statement is a string literal (`"""` or `'''`, raw or not) whose text starts, after blank lines, with `---`; the YAML between that line and the next `---` is the header, read with the same reader as a note's front matter (`Properties`), the rest is the prose. A shebang, an encoding line and comments may come before it; `r` or `u` may prefix it.
- `type: filter` makes the file a filter: `filter ls` lists only those. Without it, or with a header that doesn't parse, the file is still a filter when named by its path, with the problem shown (`filter inspect`) and the run refused, as a source with problems is.
- `description` (required): what it does and when to use it, as a skill's description; `filter ls` shows it on one line.
- `params`: the queries' schema (ADR 0026): `type` (text, number, checkbox, date, datetime; not list), `required`, `default`, `description`.
- `input`, `output`: hints, shown and never enforced (`csv`, `json`, `text`), as a source's `format`.

### 4.2 What the code gets

- `sys.stdin`: the input as text (UTF-8, a byte-order mark removed).
- `params`: a `dict` of every declared parameter with its value typed (`str`, `float`, `bool`, `datetime.date`, `datetime.datetime`), the default for what was left out, `None` for an optional parameter without one. An `--arg` the header doesn't declare is refused before the run, as a query's is.
- Whatever it prints to `sys.stdout` is the output; `sys.stderr` is for its own messages, shown on failure (§3, 9).
- Python's standard library, numpy, pandas and scipy (and their dependencies); `import` of anything else fails as `ModuleNotFoundError`.
- No network, no file system beyond Pyodide's own in-memory one, no environment, no time beyond the limit (§7).

The run succeeds when the code ends without an exception; `sys.exit(0)` ends it early and well, any other exit code is a failure.

## 5. Running filters

### 5.1 With `curl`

```
curl xc001-temperatures --param from=now-24h --filter deadband --arg column=temp --arg band=5 -o /Work/Data/xc001.csv
curl https://example.com/data.csv --filter /Work/Filters/peaks.py --arg threshold=80 | csv
```

- `--filter <name|path>` runs the filter on a 2xx body before it is written or printed; `--arg name=value`, repeated, are its parameters (`--arg` without `--filter` is refused).
- A source note may name its filter, so that whoever runs the source gets the thinned data:

  ```yaml
  filter: deadband
  filter_args: { column: temp, band: 5 }
  ```

  `--filter` on the command line replaces the source's filter, and its `--arg`s replace `filter_args` as a whole (no merging: what runs is what the line says); `--filter none` runs the source unfiltered. `curl inspect` shows the source's filter and its arguments, and the filter's problems among the source's.
- The answer line names the filter and the sizes: `wrote /Work/Data/xc001.csv  200 OK  48 KB (from 3.1 MB through deadband)  text/csv  version 7`.
- A filter's failure writes nothing and says why: `curl: deadband failed after 2.3 s: KeyError at line 14; nothing was written` (with a target), or the traceback (printed).
- The fetch log records the fetch as before; the filter is in the answer, not in the log (a later step, if people want it).

### 5.2 `filter`

```
filter ls [path]                       the filters below a path, and the built-in ones
filter inspect <name|path>             its header, prose, parameters and problems
filter run <name|path> <file> [--arg n=v]... [-o <path>]
```

- `ls`: one line per filter: its name (built-in) or path, its parameters, its description cut to one line. Built-ins come first, marked `built-in`.
- `inspect`: the description, the prose, each parameter in the queries' long form, `input`/`output`, problems, and a ready line `filter run <name> <file>` with the required `--arg`s.
- `run`: reads a file of the vault (any text file the caller may read; a note is refused: filters are for data), runs the filter and prints the output, or with `-o` writes it as `curl` does (never a note, never in a skill's folder, the caller's write rights, versions). `-o` may name the input itself: the thinned data becomes its next version, the old one stays in its history.
- A name is a built-in's, or the file name without `.py` of exactly one listed filter (ignoring case), as for sources; a path names any `.py` file.

### 5.3 Update from source

The endpoint PR 544 adds (`POST /api/account/fetch-sources/fetch`) runs the source's `filter` with its `filter_args` on the body, between the fetch and the answer, and answers the filter's output (its `Kumbu-Content-Type` from the filter's `output` hint: `text/csv`, `application/json`, `text/plain`; else the site's). A table that updates from a source thereby gets the thinned data. The web app's dialog for a table's source shows the source's filter and lets a new source name one (§5.4).

### 5.4 The filter in the source dialog

The table editor's *From a source…* (and the editor toolbar's *Table from the web*, which opens the same dialog) offers a filter for a new source: the maintainer asked for the filter script on the curl button as well (2026-12-07). Before building it, a UX review of the dialog; its findings and what was decided, each with its reason, for the maintainer to check on staging:

| # | Finding | Decision | Reason |
|---|---|---|---|
| U1 | Where does the choice live: on the table, or on the source? | **On the source note**: the dialog writes `filter:` and `filter_args:` into the new source's front matter. | One truth: an agent's `curl` of the source and every table that updates from it thin the data the same way. A per-table filter would make the same source answer differently in two places. |
| U2 | How is a filter chosen? | **An optional select, *Filter*, under the URL**: *None* first, then *Built in* (by name) and *In this vault* (by path), as `<optgroup>`s. | A vault has a handful of filters, not hundreds; a native select is accessible, keyboard-friendly and the phone's own picker. |
| U3 | How does a person know what a filter does? | **The chosen filter's `description` shows under the select**, tied to it by `aria-describedby`. | Skill-like discovery (§3, 3) for people as for agents: choose by what it does and when to use it, not by a name. |
| U4 | How are its parameters given? | **One field per declared parameter**, typed as the queries' parameters are: number (decimal keyboard), checkbox, date, date and time, options as a select, else text. The name is the label, the `description` the hint, the `default` the placeholder; a required one is marked. Only values given are written to `filter_args`. | The header's schema already says everything a form needs; leaving defaults out keeps the note short and lets it follow a changed default. |
| U5 | What happens on a typo? | **Checked before the note is written**: a required parameter left empty or a number that isn't one is said at once, and nothing is written. The server binds the values again on every run. | No half-made source note to clean up; the server stays the authority (§3, 4). |
| U6 | Can an existing source's filter be changed here? | **No: the list shows each source's filter beside its host**, and a change is made in the source note. | Changing a source changes its version, so a source another member wrote would need confirming again (ADR 0060); the dialog stays *pick or make*. |
| U7 | How is the filter named in the note? | **A built-in by its name, a vault filter by its path.** | A built-in's name means the same everywhere (§3, 7); a vault filter's file name could later match a second file and become ambiguous. |
| U8 | What if the server runs no filters? | **No select at all** (the session's `filtersEnabled`). | A choice that can only fail is no choice. |
| U9 | A vault filter with problems? | **Listed, but not selectable, marked *can't run*.** | It shows the file is found and needs fixing, without making a source that can't run. |

## 6. Built-in filters

Shipped with the server (`src/Kumbu.Core/Filters/Builtin/*.py`, embedded in the assembly), each with the header of §4.1, readable with `filter inspect`, and a model for filters people write. All read and write CSV (`sep` parameter, default `,`), keep the header and the columns, and keep the first and the last row.

| Name | Keeps | Parameters |
|---|---|---|
| `deadband` | a row when its value moved more than `band` from the last row kept | `column`, `band` |
| `outside` | the rows whose value lies outside `[low, high]`, with `around` rows of context on each side | `column`, `low`, `high`, `around` (0) |
| `spikes` | the rows whose rolling z-score over `window` rows exceeds `z`, with `around` rows of context | `column`, `window` (60), `z` (3), `around` (0) |
| `lttb` | `points` rows chosen by Largest-Triangle-Three-Buckets, so a chart of them looks like a chart of all | `column`, `x` (row order), `points` (1000) |
| `swinging-door` | the turning points of the series within `deviation`, as process historians compress (rows in time order) | `column`, `x` (row order), `deviation` |
| `resample` | one row per `every` (pandas offset: `1min`, `1h`, `1D`) with each numeric column's `how` (`mean`, `min`, `max`, `first`, `last`) | `time`, `every`, `how` (`mean`) |

The case in §1: `deadband --arg column=temp --arg band=5` keeps the drop to 550 °C and a handful of rows of the plateau; `outside --arg column=temp --arg low=685 --arg high=695 --arg around=10` keeps only the outage with ten rows around it.

## 7. The sandbox

### 7.1 The process

Each run is a new process: `deno run` of the runner (`src/Kumbu.Server/Filters/runner.mjs`) with

- `--no-prompt --cached-only --no-remote --no-config --no-npm --allow-read=<pyodide folder>` and no other permission: no network, no writes, no environment, no subprocess, no FFI, no system information;
- an empty environment but `DENO_DIR` (a folder of its own under the server's temp folder), `DENO_NO_UPDATE_CHECK=1` and `NO_COLOR=1`, so no key, connection string or path of the server reaches it;
- the job on stdin as one JSON object (`code`, `params`, `types`, `input`), the output on stdout, the error on stderr as one JSON line (`type`, `line`, `message`, `traceback`) with exit code 2, both read with a cap.

The runner loads Pyodide from the folder, loads the packages the code imports (`loadPackagesFromImports`, from the folder only), sets `sys.stdin`, `sys.stdout` and `params`, and runs the code compiled with top-level `await` allowed (Python can't connect, so there is little to await; it lets the tests try `fetch`). The spike (2026-12-07): Deno 2.9.8 with Pyodide 314.0.8; Python's `js.Deno` reading `/etc/passwd`, the environment, writing, the host name and `fetch` were each refused with `NotCapable`. 100,000 rows through a pandas deadband: 7–8 s, about half of it loading Pyodide with numpy and pandas, 414 MB at most.

### 7.2 Limits

| | Default | Setting |
|---|---|---|
| Time per run, loading included | 60 s | `KUMBU_FILTERS_SECONDS` |
| Time for a shell command that runs a filter, from its start: fetch, slot wait and loading included (ADR 0159) | 45 s | — |
| Memory per run (resident, watched every 100 ms) | 1024 MB | `KUMBU_FILTERS_MEMORY_MB` |
| Runs at once on the server | 2 | `KUMBU_FILTERS_SERVER` |
| Runs at once per person | 1 | — |
| Input, output | 15 MB each | — |
| Error text kept | 4 KB | — |

A run over its time or memory is killed (the whole process tree) and answers "filter: deadband stopped after 60 s, the limit for a run" or "… used more than 1024 MB". A run waits at most 10 s for a slot, then answers that the server is busy (`Unavailable`). A command of the shell answers within 45 s of its start, so that an MCP client that gives up at 60 s still reads why: "filter: deadband stopped after 45 s, the limit for a command that runs a filter, waiting for the server and starting Python included" (ADR 0159). Update from source in the web app has no such client and keeps the run's own limit.

### 7.3 Why this is enough, and what it isn't

Deno's documentation counts its permissions as one layer, not a whole boundary for hostile code. The layers here: WebAssembly (Python can't leave Pyodide's memory but through its JavaScript bridge), Deno's permissions (the bridge reaches nothing), a process of its own with an empty environment (a Deno or V8 escape finds no key in Deno's environment; it runs as the server's user, though, and could read what that user may read on disk, `/data` included, and open connections, MongoDB included, which is why it is off by default and the operator's call; since the 2026-12-10 security audit the server is not dumpable, so the server's environment and memory are closed to it, and the container has no capabilities: ADR 0160), limits on time and memory. For a hosted service with strangers' code (1.2.0), a VM or gVisor boundary around the runner is the next layer; recorded in the ADR.

### 7.4 Switching it on

`KUMBU_FILTERS=true`, off by default. Off, `filter run`, `curl --filter` and a source with a filter answer "filters are switched off on this server"; `filter ls` and `inspect` still work, as reading files does. The image carries Deno (from `denoland/deno:bin`, pinned by digest) and Pyodide's files for the server (`/app/pyodide`); `KUMBU_FILTERS_DENO` and `KUMBU_FILTERS_PYODIDE` point elsewhere outside the image (development, tests).

## 8. Increments

1. **Spec and ADR** (this).
2. **Core:** the header reader, `Filters` (list, find, built-ins), `IFilterRunner`, `filter ls|inspect|run`, `curl --filter --arg` and the source keys, with a fake runner in the tests.
3. **Server:** the Deno runner, its limits and options, the built-in filters, Dockerfile and the build of Pyodide's server folder, CI job with Deno.
4. **Update from source:** the filter in PR 544's endpoint, once merged.
5. **Docs:** README, `help`, the tour, security architecture, the skill text where agents learn about curl; the changelog entry.
6. **Web app:** the filter picker in the source dialog (UX review first).

## 9. Tests

- Core (xUnit, fake runner): the header reader (quotes, raw strings, shebang, missing `---`, bad YAML, a non-filter); `filter ls` lists built-ins first and vault filters by header; names resolve as sources do and a vault file never shadows a built-in name; `--arg` typed and refused when undeclared or missing; `curl --filter` writes the runner's output and names the filter; `--filter none`; a source's `filter:` and `filter_args`; a failure with a target quotes no data; `filter run -o` over its input makes a version; a note as input is refused; switched off.
- Server (xUnit, `Needs=Deno`, skipped without Deno and the Pyodide folder; a CI job of its own has both): a run's output; the network, file system and environment refused from Python; the time limit kills a `while True`; the memory limit kills a growing list; each built-in filter on a fixture, the §1 case among them.
