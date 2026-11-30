# Queries in the web app: plan

> **For agentic workers:** carry this plan out task by task, test first. Steps use checkbox (`- [ ]`) syntax. Each task is its own pull request unless it says otherwise; merge after green CI.

**Goal:** the queries UI of 0.8.0 as decided in `docs/superpowers/specs/2026-11-29-queries-ui-design.md` (the spec), with the data-side work it needs. ADRs 0053 (where a query runs) and 0054 (semantic text).

**Shape:** four tracks that run in parallel from day 1, held together by one result contract (§1) that is fixed before any of them starts. Track A changes the engines, B the plumbing between engines and app, C the read side of the UI, D the write side. C and D build against a fake runner that returns contract-shaped results, so neither waits for A or B; the real runner replaces the fake in B4.

**Tech stack:** C# (.NET 10, xUnit), the conformance cases in `tests/query-conformance/`, TypeScript in `packages/eidolon-core` and `web/` (React 19, Tailwind on the theme's tokens, Vitest with Testing Library), the `yaml` package (a dependency of the Eidolon core; D1 adds it to `web/` at the same version, already in the lockfile).

## Ground rules

- `pnpm -C web install --frozen-lockfile` first after a pull. Red test first, then green, then commit; stage files by name.
- Engine changes: the conformance case first (`source: spec` until the oracle confirms, `source: kumbu` with `reason:` where we deliberately differ), then C#, then TypeScript; `query execute`, `help query` and the `create-query` skill follow in the same pull request.
- The sync code of the Eidolon core is vendored into the Obsidian plugin: a change in `src/engine`, `src/api` or `src/live` names in its pull request that the plugin's copy must move.
- **Accessibility is an acceptance criterion of every UI task** (spec §0a): its tests query by role and name, cover the keyboard path, the live region's announcements and where focus goes.
- British English, the surrounding comment density, SPDX headers. New shortcuts go into `web/src/shortcuts/registry.ts`. No new dependency without saying why in the pull request.
- ADR numbers: 0053 and 0054 are this work's; ask the coordinator before taking another.

## 1. The result contract (fixed first, in A0)

Both paths, the tab's Worker and the server's endpoint, give the UI this shape (TypeScript in `packages/eidolon-core/src/query/run.ts`, the server's JSON the same, camelCase):

```ts
/** One run of one view, as the UI shows it. */
export interface QueryRun {
  view: string;                 // the view run
  views: string[];              // every view of the query, for the tabs (F1)
  columns: string[];            // as written in `order`
  total: number;                // rows after the filters, before `limit` (X2)
  limit: number | null;         // the view's own limit as written
  rows: RunRow[];               // in display order: by group, then by sort
  groups: RunGroup[] | null;    // null without groupBy
  summaries: RunSummary[];      // over all rows (empty when the view has none)
  warnings: RunWarning[];
  meaning: RunMeaning | null;   // only for a query with `meaning:`
  asOf: string | null;          // ISO time; only from the tab, only when the copy is behind (X1)
}
export interface RunRow { path: string; isNote: boolean; cells: Cell[]; group: number | null; editable: boolean[] | null }
export interface RunGroup { property: string; value: Cell; count: number; summaries: RunSummary[] }
export interface RunSummary { column: string; fn: string; value: Cell; skipped: number }   // skipped: error values left out
export interface RunWarning {
  code: string; message: string; view: string | null; expression: string | null; position: number | null;
  notes: { path: string; value: string }[] | null;   // type-mismatch: the first 20 (T1)
  noteCount: number | null;
}
export interface RunMeaning { property: string; text: string; min: number | null; as: string; notUnderstood: number }
export interface RunFailure { code: string; message: string; position: number | null; param: string | null }

export type Cell =
  | { t: "null" } | { t: "text"; v: string } | { t: "checkbox"; v: boolean }
  | { t: "number"; v: number | "NaN" | "Infinity" | "-Infinity" }
  | { t: "date"; v: string; time: boolean }           // ISO, no zone
  | { t: "duration"; months: number; days: number; ms: number }
  | { t: "list"; v: Cell[] } | { t: "object"; v: [string, Cell][] }
  | { t: "link"; path: string; display: string | null; resolved: boolean }
  | { t: "file"; path: string } | { t: "regex"; v: string }
  | { t: "error"; message: string };
```

The request: `{ path, view?, args: Record<string, string | string[]>, rows?, block?, sort?: { column, direction: "ASC" | "DESC" }, source? }`. `source` is the whole edited text of the query note or `.base` at `path` (D, the live preview in Edit query before Save): the host reads it as the note at `path`, so its read rights, its work budget and its `this` are that note's, and the engines see one more `QueryNote`, nothing new; the host bounds its size as it bounds a written note. *Why:* the preview shows what Save would store, without storing it. `sort` is the column a header sorts by (R1), as written in `order`, and replaces the view's own `sort` for this run; empties and then errors stay last in either direction, and a column the view doesn't show is the call error `unknown-column`. *Why in the engine:* the screen holds only the rows it was sent, so sorting a run cut at 50 of 240 there would sort the wrong 50. With `groupBy` (A4), a sort by the grouped column orders the groups only (spec 5.4). `block` is the one base block of a note whose views a block shown in it runs, counted from 0 among the note's top-level ```base blocks (`Query.block` / `Query.Block`): with it, `views` and the default view are that block's only, a block without views runs as `Table`, and a block the note hasn't is the call error `unknown-view`. *Why:* a note with two blocks shows two tables, each with its own tabs, while the note stays one query with one set of parameters. `rows` is how many rows this screen wants worked out, and replaces the view's own `limit` for this run in either direction: a block asks `min(limit ?? ∞, 50)` (F5), Show all asks `total` (F9), Show 200 more `shown + 200` (R6); without it the view's `limit` holds, as for agents. Summaries always cover the rows the view's `limit` keeps, never the screen's cut (spec §0b item 3). *Why one knob:* the screen's cap and Show all are the same question, how many rows to send; `total` and `limit` in the run let the UI say which cut it is. *Why one shape:* the UI must not know which engine answered (ADR 0053); the cells carry their type so F2 renders without guessing; `editable` is the server's or copy's answer to "may this reader write this note's property" (V2), null for read-only vaults. Built in A0: `packages/eidolon-core/src/query/run.ts` and `src/Kumbu.Core/Queries/QueryRun.cs`, held to one JSON by the conformance case `bases/a-run-as-the-app-receives-it.yaml`.

## Track A: the engines (both, conformance first)

Files: `src/Kumbu.Core/Queries/`, `src/Kumbu.Core/Sh/Commands/QueryCommand.cs`, `packages/eidolon-core/src/query/`, `tests/query-conformance/`.

- [ ] **A0 · The contract.** `QueryRun` and `Cell` as §1 in both engines (C# records with the same JSON), a `toCell` from `Value` in each, and the conformance runner reading `total`. Red: the conversion of every value kind, NaN and the infinities, a link without a target. *First, the same day: C and D build on it.*
- [ ] **A1 · `total`** (X2). Red: a case with `limit` names its total; `query execute` prints `By day: 20 of 240 rows`.
- [x] **A2 · `min` / `max` for number parameters** (G10). `QueryParam` gains `min` and `max` (null without), and the core exports `checkArgument(param, values)`, the `param-value` message a call would throw or null, for Track C's form (G7). Red: `params` cases for a value under, over and at the bounds (`param-value`), `min` above `max` (`params`), on a non-number parameter (`params`); `query inspect` shows the range.
- [x] **A3 · Unsupported views** (R3). Done: the case `bases/views-kumbu-shows-as-a-table.yaml` holds both engines to the warnings' codes and words. Red: a view `type: cards`, `list`, `kanban` or any other but `table` runs as a table and warns `view-type` ("Cards view arrives in Kumbu² 1.0; shown as a table until then."); `rowHeight` on a table is ignored silently; a key no view type has warns `view-option` (spec §0b item 6).
- [x] **A4 · `groupBy`.** Done: `QueryResult.groups` (property, value, count) in both engines, the run's `groups` and each row's `group`; values without an order (checkboxes, lists) group as their first rows come, as they sort; the request's `rows` cuts as `limit` does, before grouping; `query execute` names each row's group. Red, cases (spec §0b items 1–2): groups by value ascending unless `direction` says otherwise, "No value" last in both directions, errors after it; rows keep the view's sort within a group; `limit` cuts the sorted rows before grouping, so a group can vanish (`source: obsidian 1.15.1`); `total` counts rows.
- [x] **A5 · Summaries** (spec §0b items 3–5). First the list methods `mean`, `median`, `stddev` (population), `sum`, `max`, `min`, numbers only, `mean` dividing by the numbers it adds (`source: kumbu`). Then the summaries: the view's `summaries:` (column → name), the top-level custom ones (name → formula over `values`), the twelve built-ins as Obsidian's formulas, `skipped` counting what is neither empty nor taken; per group and over the rows the view's `limit` keeps (not the request's `rows`). Red, cases: each built-in over the oracle's six notes with its values from the run (`source: obsidian 1.15.1`, Average `source: kumbu`), a custom summary, per group. Both engines charge the work (ADR 0040).
- [x] **A6 · `type-mismatch` with its notes** (T1). Red: the warning carries the first 20 notes with their values and the count; `query check` prints them; the warning for a run (not only for `check`) so the badge can show it.
- [x] **A7 · `query properties set <property> <type> [path]`** (T7). Writes `.obsidian/types.json` of the vault (creating it), keeps every other key and its formatting where it can, refuses a type Obsidian hasn't and `semantic` (that is B6's list, not a type); read-only vaults refuse. Red in `QueryCommandTests`. The core function is the one B6's endpoint calls.
- [ ] **A8 · `icon()` and `image()`.** `icon(name)` a value of kind icon from the app's icon set (unknown names null with a warning); `image(path)` only for an attachment of the vault (anything else null, warns `image-external`). Two new `Cell` kinds `{ t: "icon"; name }`, `{ t: "image"; path }`. Last in the track; cut if the week runs short.

## Track B: plumbing (server, copy, Worker, router)

Files: `src/Kumbu.Server/Api/` (a new `QueryApi.cs`), `src/Kumbu.Server/Api/SyncApi.cs`, `packages/eidolon-core/src/engine/`, `src/store/`, `web/src/queries/` (new), `web/src/offline/`.

- [ ] **B1 · `POST /api/vaults/{vault}/query`** with the request of §1, answering `QueryRun` or `RunFailure` (400 with the code; 404 for a query the caller can't read). The run is cancelled when the request is aborted (Stop on the server path, X1). Errors listed with `.Errors(...)` as the other endpoints. Red: xUnit API tests for a run, each failure code, an aborted request, a member of a shared vault seeing only their rows, `meaning:` with the fake provider.
- [ ] **B2 · Times in the version list.** `VersionEntry` gains `createdAt` and `writtenAt` (additive; the plugin ignores them); the copy keeps both in its sealed entries, and the query note's `ctime`/`mtime` come from them, not from the copy's own write. Red: SyncApi tests, an engine test that an update keeps the server's times. Names the plugin's copy.
- [ ] **B3 · `types.json` in the copy.** `.obsidian/types.json` becomes the one dot path the engine syncs (`eligibility`, a test first), read-only from the copy's side unless written through B6; the copy's query reads it. Red: an engine test that it arrives and updates; a query in the tab and on the server giving the same converted values (one conformance-style test over both).
- [ ] **B4 · The query Worker and the router** (ADR 0053). `web/src/queries/runner.ts`: one `run(request): { result: Promise<QueryRun>, stop(): void }`. Kept vault, caught up, first download complete, no `meaning:` → the Worker; otherwise the server (offline: `meaning-offline` / "Needs a connection" without a request). The Worker is created per vault on first use, gets the vault's files once (paths, texts, sizes, times, `types.json`) and their changes from the copy after; Stop terminates it and the next run starts a new one. `asOf` set when the engine is polling or behind. Re-runs are the caller's (C), triggered by an event the runner publishes when the copy takes in a change of the vault. Red: the routing table as unit tests; the Worker by a fake transport in Vitest; a stop mid-run.
- [ ] **B5 · The vault index outside the Worker.** If B4 measures that the transfer per new Worker is slow for 5,000 notes (over ~200 ms), keep the files in a long-lived index worker and give each query Worker a `MessagePort`; otherwise skip. Measure first, write the measurement into the pull request.
- [ ] **B6 · Semantic properties** (ADR 0054). The vault configuration's list (default `summary`, `description`), `GET/PUT /api/vaults/{vault}/properties/semantic`, the embedding of a newly listed property's values through the existing queue, the progress per property (`embedded`, `total`), `meaning.property` and `query check` reading the list; `PUT /api/vaults/{vault}/properties/{name}/type` calling A7's core function. Red: xUnit for the list, the queue picking up existing values, the progress counts, a non-owner refused. `docs/security-architecture.md` §5.5 follows.

## Track C: the read side of the UI

Files: `web/src/queries/` (new: `BaseBlock.tsx`, `cells.tsx`, `ParamForm.tsx`, …), `web/src/note/MarkdownView.tsx` (the wiring only), `web/src/search/`, `web/src/palette/`, the tree and the graph. Until B4 merges, a fake runner (`web/src/queries/fakeRunner.ts`) returns contract-shaped results from fixtures.

- [ ] **C1 · `BaseBlock`** (5.1, F1–F6, F8–F9). The header (view label or tabs, a select from four on; count "12 rows", "10 of 12", "11 rows · 5 groups"; warnings badge expanding in place; ⋯ with Refresh, Show code, Make into query, Copy as command, Copy as Markdown table, Copy as CSV), cells by type (F2, never Markdown or HTML), error cells opening on tap (F3), sideways scroll with a synchronised sticky header clone and a sticky first column (F4), 50 rows then Show all (F5), the states (F6) with the delayed spinner and Stop, row tap and the row's ⋯ (F8). Red first: each cell kind's rendering and accessible name; the count strings; the states; Copy as CSV/Markdown of a fixture; keyboard through tabs, sort headers and the ⋯; the live region's announcements.
- [ ] **C2 · Base blocks in notes** (F7, E6, E8). `MarkdownView` renders a ` ```base ` block as `BaseBlock` with `this` = the note; Write stays plain YAML; a warning with a position, tapped, puts the caret there in Write; blocks run only when scrolled into view. Red: a note with two blocks runs the visible one; the caret jump.
- [ ] **C3 · The query note's view** (5.2). The indicator "Query · N parameters" in the window bar (a chip on phones) with the schema and "Edit in Write" (G1); `type` and `params` hidden from the properties box in Read; `ParamForm` above the first block (G2), its widgets (G6), the engine's validation on blur (G7), runs on change with the debounces (G3), "Fill in `month` to see results." (G4); the URL as the truth with replace/push and the quiet "Ignored from the link" (G5); Copy as command (G8, spec §0 item 1). Red: each widget by type, the URL round trip, Back after typing, an invalid value from a link.
- [ ] **C4 · Embedded queries** (5.3). `![[Query]]` and `![[Query#View]]` (and `.base`) as the embed card with "↳ Name", the block without a second frame (E1), the argument line with sources and the jump to the property (E2), E3 with **Add month** through "Add frontmatter" (#399) and the property focused, E4's message, E5's pinned view, E7's compact card at the second level, E9's debounced re-run while typing in the properties box. Red for each.
- [ ] **C5 · Sort, groups, summaries on screen** (5.4). Header sort per device per note and view (R1) with "Sorted by `due` ↓ · this device only", Reset and **Save to query** (R2, through D1's surgical write; the button only for writers, naming the note in an embed); group header rows, collapsible per device, sticking left; summary rows per group and "All rows", "· 1 skipped"; Show 200 more in query notes (R6). Red: the sort cycle, `aria-sort`, `aria-expanded` on groups, Save writing only `sort:`.
- [ ] **C6 · Finding queries** (5.7). The "Queries" chip in search (Q1, the list of `query ls` with first sentence and parameters; needs a small endpoint or the copy's `Query.list`, B1's file), "Run query…" in the palette with the small form (Q2), the table icon in the tree (Q3), the node shape in the graph (Q4), "Used in N notes" in the indicator (Q5). Red per surface.

## Track D: the write side of the UI

Files: `web/src/queries/edit/` (new), the properties box (`Properties` in `web/src/note/NoteView.tsx:843`, and its sheet), `web/src/routes/settings/` (a Vault › Properties tab). D starts with D1 and D4, which don't touch C's files; D2 and D3 start once C1 is merged.

- [ ] **D1 · Surgical YAML** (C8). `web/src/queries/edit/baseYaml.ts` over the `yaml` package's Document API: read a base block or a query note's frontmatter, change a node (a filter, `sort:`, `groupBy`, `summaries`, `order`, `limit`, `params.x`, `meaning`), write back with every untouched byte kept (comments, order, quoting, flow style). Red: round trips byte for byte across a corpus of real-looking bases (comments, anchors, flow maps, CRLF); each operation changing only its node; the expressions the dialog can't read kept as they are (C1).
- [ ] **D2 · The editor dialog "Edit query"** (5.5). The sentences (C2) over D1's model, operators by type from `query properties` (C3), ask when run creating parameters with their names and `min`/`max` and `type: query` (C4, C11), options proposed from the vault's values (C12), the two default switches (C5), the Sum up section (one per column), the live preview with Result and YAML tabs and "Try with", the grey "Expression · Edit in Write" rows, Ask your AI instead (C10), the entry points (C6), Convert to note for `.base` (C9), "is about" and the thresholds (M7, M8). Full-screen sheet on phones. Red: each sentence to its YAML and back; nothing lost from an expression the dialog can't read; focus trapped and returned; the whole dialog by keyboard.
- [ ] **D3 · Editing values in cells** (5.6). Editable cells (from `RunRow.editable`) as properties fields with the properties box's save, version tokens, conflict prompt naming the note (V6) and offline writes (V1); checkboxes real where editable (V3); a row that no longer matches stays dimmed with Undo (V4); on phones the properties box's sheet (V5). Red: a save through the existing hook; the conflict prompt; Undo; a read-only cell refusing focus for editing.
- [ ] **D4 · Property types** (5.8). The type menu under a property's name in the properties box (T2) with its vault-wide line, usage and confirmation; the mismatch marker and the unambiguous quick fix (T4); "Not set · looks like a number" (T5); Semantic text with its confirmation and progress (B6); Settings › Vault › Properties (T6) as a `BaseBlock` over `query properties`. Until B6 merges, against a fake. Red: the confirmation's text for "all fit" and "1 doesn't fit"; no note is written by a type change (T3).
- [ ] **D5 · Meaning on screen** (5.9). The closeness bar relative to the best, exact on tap and in the accessible name (M1); the "Ranked by meaning" line with the threshold and "2 notes aren't understood yet" (M2, M3); the offline and provider-down states (M4, M5); the wide parameter field with 600 ms debounce and three characters (M6). Red for each.

## Order, dependencies, parallel runs

| Day | A (engines) | B (plumbing) | C (read UI) | D (write UI) |
|---|---|---|---|---|
| 1 | A0, A1, A2 | B1, B2 | C1 on the fake | D1 |
| 2 | A3, A4, A6 | B3, B4 | C2, C3 | D4 on a fake |
| 3 | A5 (after the oracle), A7 | B5 (if measured), B6 | C4, C5 | D2 |
| 4 | A8 | B4 replaces the fake everywhere | C6 | D3, D5 |
| 5 | hand tests, the screen-reader pass, fixes, then `0.8.0-pre.1` |||

- A0 merges before anything else on day 1; it is small.
- C5's Save to query needs D1; D2 and D3 need C1; D4's overview needs C1; B4 needs A0; B6 needs A7's core function.
- Disjoint files: A in `Kumbu.Core/Queries` and the Eidolon core's `query/`; B in `Kumbu.Server/Api`, the Eidolon core's `engine/`, `store/` and `web/src/offline`, plus `web/src/queries/runner.ts`; C and D in `web/src/queries/` in separate files, meeting in `MarkdownView.tsx` (C only) and the properties box (D only).

## Hand-offs to Chris

- ~~**The oracle run**~~ done 2026-11-29 (spec §0b).
- **The release**: the pre-release tag after day 5, on his console.
