# Find and replace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Find and replace in one note (Ctrl+F, Ctrl+H) and across a vault or folder (Ctrl+Shift+F), with regex and capture groups, on the agents' `replace` engine.

**Architecture:** `Replacer` (server) gains regex and case-insensitive matching and a structured preview; the `replace` tool renders it as text, a new session-only REST endpoint as JSON, and the apply may take a subset of the plan's notes. The web app gets a pure matching module (`web/src/find/`), a find bar in Write mode, and a Text mode with replace in the search sheet.

**Tech Stack:** C# / .NET 10, xUnit; React 19, Vite, Tailwind, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-30-find-and-replace-design.md` (ADR 0057). Read it first; this plan does not repeat it.

## Global Constraints

- British English in code, comments, docs and UI copy; `// SPDX-License-Identifier: AGPL-3.0-or-later` atop new source files.
- Agents' defaults stay: `regex = false`, `ignore_case = false`, literal replacement without `$` handling.
- Regex: .NET `RegexOptions.Multiline | RegexOptions.CultureInvariant` (+ `IgnoreCase`), match timeout 250 ms per note; JS `RegExp` flags `gmu` (+ `i`).
- Replacement syntax with regex: `$1`…`$9`, `$<name>`, `$&`, `$$`; refuse `${…}`, `` $` ``, `$'`, `$_`, `$+` with a hint.
- At most 1,000 matches per preview; more → 400 "narrow the path".
- REST endpoints are session only (`SessionOnlyMetadata.Instance`).
- Every new shortcut goes into `web/src/shortcuts/registry.ts`.
- Accessibility is acceptance: labels, `aria-pressed`, `aria-invalid`, a polite live region for the count, keyboard everywhere, focus returns on close.
- Build/test: `dotnet test --solution Kumbu.slnx`, `pnpm -C web test --run`, `pnpm -C web build` (install first with `pnpm -C web install --frozen-lockfile`).

## Review Focus

- **Zero-length regex matches** (`^`, `\b`, `x*`): must not loop forever, on either side; a replacement at an empty match inserts. Tests in Tasks 1 and 3.
- **CRLF notes**: matched as `\n`; offsets in the textarea are the textarea's own (it holds `\n` already). Test in Task 1.
- **Unicode** (`ü`, emoji surrogate pairs) with whole word and case: `Ü` finds `ü` with ignore case; whole word treats letters of any script as word characters. Tests in Tasks 1 and 3.
- **A note changed between preview and apply**, including one the user unticked: an unticked note that changed must not fail the apply. Test in Task 2.
- **Catastrophic pattern** (`(a+)+$` on a long run of `a`): the server answers with a timeout error, never hangs. Test in Task 1.

---

### Task 1: Regex, case and a structured preview in the engine

**Files:**
- Modify: `src/Kumbu.Core/Notes/Replacer.cs`
- Modify: `src/Kumbu.Server/Mcp/WriteTools.cs` (the `replace` tool: `regex`, `ignore_case` parameters)
- Modify: `src/Kumbu.Core/Sh/Manual.cs` (`ReplaceDescription`: regex, ignore_case, replacement syntax)
- Test: `tests/Kumbu.Core.Tests/Notes/ReplacerTests.cs`

**Interfaces:**
- Produces:
  - `public sealed record ReplaceOptions(bool Word, bool Regex, bool IgnoreCase);`
  - `public sealed record ReplaceMatch(int Line, string LineText, int Start, int End, string Replacement);` (Line 1-based; Start/End within LineText; Replacement is `""` for a find)
  - `public sealed record ReplaceNote(string Path, string Version, IReadOnlyList<ReplaceMatch> Matches);`
  - `public sealed record ReplacePreview(IReadOnlyList<ReplaceNote> Notes, int Total, IReadOnlyList<string> LinkWarnings, IReadOnlyList<string> NamedAfter, string? Plan);`
  - `Task<(ReplacePreview? Preview, string? Error)> PreviewAsync(string path, string find, string? replacement, ReplaceOptions options, CancellationToken ct)` — no plan when `replacement` is null.
  - `Task<(ReplaceResult? Result, string? Error, IReadOnlyList<string> Changed)> ApplyAsync(string path, string find, string replacement, ReplaceOptions options, string plan, IReadOnlyList<string>? notes, string? message, CancellationToken ct)` with `public sealed record ReplaceResult(int Replaced, int Notes, IReadOnlyList<NoteVersion> Versions);`
  - `RunAsync(pathText, oldText, newText, word, plan, ct, message, regex = false, ignoreCase = false)` keeps the tool's text output, rendered from `PreviewAsync`.
  - `ReplacePlan` gains `Regex`, `IgnoreCase`.

- [ ] **Step 1: Write the failing tests** in `ReplacerTests.cs`, following its existing fixtures:
  - `Regex_replaces_with_groups`: `"Hecate 2024, Hecate 2025"`, find `Hecate (\d+)`, replace `$1 Hecate` → `"2024 Hecate, 2025 Hecate"`.
  - `Regex_named_groups_use_javascript_syntax`: `(?<y>\d{4})` with `[$<y>]` → `[2024]`.
  - `Regex_refuses_dotnet_only_replacement_syntax`: `${y}` → error containing `$<name>`.
  - `Literal_replacement_keeps_dollars`: without regex, replacement `$1` lands as `$1`.
  - `Ignore_case_matches_unicode`: `"Über über"`, find `über`, ignore case → 2 matches.
  - `Regex_caret_is_per_line_and_empty_matches_insert`: `"a\nb"`, `^` → `> ` gives `"> a\n> b"`.
  - `Regex_word_wraps_in_boundaries`: `word` + regex `cat` in `"cat cats"` → 1 match.
  - `Crlf_note_matches_at_line_end`: content `"one\r\ntwo"`, regex `one$` → 1 match.
  - `Catastrophic_pattern_times_out`: `(a+)+$` on `new string('a', 40) + "!"` → error mentioning the time limit, within 5 s.
  - `Invalid_pattern_is_an_error`: `(` → error naming the pattern.
  - `Preview_without_replacement_finds_and_has_no_plan`.
  - `Preview_refuses_more_than_1000_matches`.
  - `Apply_changes_only_the_given_notes`: plan over two notes, apply with one path → the other unchanged.
  - `Apply_refuses_a_note_outside_the_plan`.
  - `Apply_ignores_an_unticked_note_that_changed`.
  - `Link_warnings_cover_regex_matches`: a regex that changes `[[Hecate]]` to `[[Nowhere]]` warns.

- [ ] **Step 2: Run them** — `dotnet test --solution Kumbu.slnx --filter FullyQualifiedName~ReplacerTests`; expected: the new ones fail.

- [ ] **Step 3: Implement.** Matches become spans `(Index, Length, Replacement)`; literal and regex produce them through one method; the literal path keeps `Matches(string, string, bool)` behaviour (public, used elsewhere: check with `rg`). For regex, translate the replacement once (`$<name>` → `${name}`, refuse the others) and compute each span's replacement with `Match.Result`. Word with regex: `(?<![\p{L}\p{N}_])(?:pattern)(?![\p{L}\p{N}_])`. Catch `RegexMatchTimeoutException` and `ArgumentException`. The 1,000 cap applies to the preview total. `NamedAfter` only for literal finds. Tool parameters: `bool regex = false`, `bool ignore_case = false`, with descriptions in the existing style.

- [ ] **Step 4: Run the Replacer tests and the whole Core project**; all pass (4 skip without the model).

- [ ] **Step 5: Commit** — "Let replace match regular expressions and ignore case".

### Task 2: The REST endpoints

**Files:**
- Create: `src/Kumbu.Server/Api/ReplaceApi.cs` (`MapReplaceApi`, registered beside the other APIs in `Program.cs`)
- Modify: `web/src/api/schema.d.ts` (regenerate with `pnpm -C web gen:api` against a running server; if none can run here, edit it by hand to match the OpenAPI exactly, in the generator's shape)
- Test: `tests/Kumbu.Server.Tests/Notes/ReplaceApiTests.cs` (pattern: `CalloutsApiTests`)

**Interfaces:**
- Consumes: Task 1's `PreviewAsync`, `ApplyAsync`, records.
- Produces:
  - `POST /api/replace/preview` body `ReplaceRequest { path, find, replace?, regex, ignoreCase, word }` → 200 `ReplacePreviewView { notes: [{ path, version, matches: [{ line, lineText, start, end, replacement }] }], total, linkWarnings, namedAfter, plan? }`; engine errors → 400 with the message.
  - `POST /api/replace` body `ReplaceApplyRequest { path, find, replace, regex, ignoreCase, word, plan, notes: string[] }` → 200 `ReplaceAppliedView { replaced, notes, versions: [{ path, version }] }`; changed since preview → 409 with `changed: string[]`.
  - Both `SessionOnlyMetadata.Instance`, `.Errors(400, 401, 403, 404, 409, 503)` as fits.

- [ ] **Step 1: Failing tests**: `Preview_lists_matches_per_note`, `Preview_without_replace_has_no_plan`, `Apply_changes_the_ticked_notes`, `Apply_after_a_change_is_409_with_the_note`, `Api_key_is_refused` (session only), `Bad_pattern_is_400`.
- [ ] **Step 2: Run** `--filter FullyQualifiedName~ReplaceApiTests`; fail.
- [ ] **Step 3: Implement** the endpoints, thin over the engine; validate the body at the boundary (non-empty `find`, `notes` non-empty and unique).
- [ ] **Step 4: Run** the filter, then the whole suite; pass.
- [ ] **Step 5: Commit** — "Offer replace across notes to the web app".

### Task 3: The browser's matching module

**Files:**
- Create: `web/src/find/match.ts`, `web/src/find/match.test.ts`

**Interfaces:**
- Produces:
  - `export type FindOptions = { regex: boolean; ignoreCase: boolean; word: boolean };`
  - `export type Found = { start: number; end: number };`
  - `export function compile(find: string, options: FindOptions): RegExp | { error: string }` — flags `gmu` + `i`; literal escaped; word as `(?<![\p{L}\p{N}_])(?:…)(?![\p{L}\p{N}_])`.
  - `export function findAll(text: string, pattern: RegExp, limit = 10_000): Found[]` — advances past empty matches.
  - `export function replacementOf(text: string, found: Found, pattern: RegExp, replacement: string, regex: boolean): string` — `$1`…, `$<name>`, `$&`, `$$` when regex, else literal.
  - `export function replaceAll(text: string, pattern: RegExp, replacement: string, regex: boolean): { text: string; count: number; first: number; last: number }` — `first`/`last` span the changed region, for one undoable edit.
  - `export function checkReplacement(replacement: string): string | null` — the same refusal as the server.

- [ ] **Step 1: Failing tests** mirroring Task 1's cases (groups, named groups, refused `${y}`, literal `$1`, ignore-case `Über`, `^` per line inserting, word with regex, invalid `(`), plus `findAll_stops_on_empty_matches` (`x*` over `"abc"` terminates with 4 empty matches).
- [ ] **Step 2: Run** `pnpm -C web test --run src/find`; fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**; pass.
- [ ] **Step 5: Commit** — "Match find patterns in the browser as the server does".

### Task 4: Shortcuts

**Files:**
- Modify: `web/src/shortcuts/registry.ts` (+ its test if there is one; the shortcuts window lists from it)

**Interfaces:**
- Produces: `Shortcut` gains `mac?: string[]`; `keysOf` uses it on a Mac. Entries: `find` (`Mod`,`F`, group "Write mode"), `replace` (`Ctrl`,`H`; mac `⌥`,`⌘`,`F`), `find-next` (`Enter / F3`), `find-previous` (`Shift`,`Enter / F3`), `find-vault` (`Mod`,`Shift`,`F`, group "Everywhere"); copy as in the spec's table.
- Produces: `export function isReplaceKey(e: KeyboardEvent): boolean` and `isFindKey`, `isFindVaultKey` in `web/src/find/keys.ts`, matching the platform rules (Mac: ⌥⌘F; else Ctrl+H, no Alt/Shift/Meta).

- [ ] **Step 1: Failing tests** for `keysOf("replace")` on a Mac and not, and for the three key predicates.
- [ ] **Step 2–4:** run, implement, pass.
- [ ] **Step 5: Commit** — "Register the find and replace shortcuts".

### Task 5: The find bar in Write mode

**Files:**
- Create: `web/src/find/FindBar.tsx`, `web/src/find/FindBar.test.tsx`, `web/src/find/MatchMarks.tsx` (the mirror layer)
- Modify: `web/src/note/MarkdownEditor.tsx` (open the bar on the keys, mount it above the textarea, the mirror behind it)
- Modify: the Read-mode view that handles note keys (find where `read-write` Mod+E is handled, `rg -n "read-write|labelOf\(\"read-write" web/src`) so Ctrl+H switches to Write with the bar open in replace

**Interfaces:**
- Consumes: Task 3's module, Task 4's predicates; `apply(area, edit, onChange)` from `web/src/note/textEdit.ts` for every replace (so undo works).
- Produces: `<FindBar area={HTMLTextAreaElement} value={string} onChange={(v: string) => void} replace={boolean} onClose={() => void} />`.

- [ ] **Step 1: Failing tests** (Testing Library, in the style of `MarkdownEditor.test.tsx`):
  - `Ctrl+F opens the bar with the selection as the find text`.
  - `typing shows "2 of 5" and selects the match in the textarea`; the count sits in a `role="status"` region.
  - `Enter and Shift+Enter step and wrap`; `F3` too.
  - `toggles are buttons with aria-pressed` and change the count.
  - `an invalid regex sets aria-invalid and shows why; Replace all is disabled`.
  - `Ctrl+H shows the replace row; Replace replaces the current match and moves on`.
  - `Replace all is one edit` (one `apply` call; the value is fully replaced).
  - `Esc closes and focuses the textarea with the match selected`.
  - `the bar is a search landmark labelled "Find in note"`.
  - Read mode: `Ctrl+H switches to Write with the replace row open`.
- [ ] **Step 2: Run**; fail.
- [ ] **Step 3: Implement.** Toggle state remembered in `localStorage` (wrapped in try/catch). The mirror layer copies the textarea's font, padding, width and scroll (see `web/src/note/caretOf.ts` for the mirrored styles) and marks matches with `<mark>`; it is `aria-hidden`. The count's live text updates once typing rests (debounce 300 ms).
- [ ] **Step 4: Run** the web tests and `pnpm -C web build`; pass.
- [ ] **Step 5: Commit** — "Find and replace in the note being written".

### Task 6: Text mode and replace in the search sheet

**Files:**
- Modify: `web/src/state/editor.ts` (`SearchMode` gains `"text"`), `web/src/search/ModeChips.tsx` (Text chip, offline-dimmed), `web/src/search/SearchSheet.tsx`
- Create: `web/src/search/TextReplace.tsx`, `web/src/search/TextReplace.test.tsx`, `web/src/search/useReplace.ts`
- Modify: the global key handling that opens the search sheet (find with `rg -n "setOverlay\(\"search\"" web/src`) for Ctrl+Shift+F → sheet in Text mode

**Interfaces:**
- Consumes: Task 2's endpoints via `api.POST`; Task 3's `checkReplacement` for instant feedback.
- Produces: `useReplacePreview(request)` (debounced 200 ms like `useSearch`) and `useApplyReplace()` (a mutation that invalidates the notes' queries on success).

- [ ] **Step 1: Failing tests:**
  - `Ctrl+Shift+F opens the sheet in Text mode with the open note's vault`.
  - `results group by note with a labelled checkbox each, ticked`.
  - `with a replacement, lines show <del> and <ins>`.
  - `link warnings show above the list`.
  - `the button says "Replace in 2 notes" and sends only the ticked paths`.
  - `a 409 says which notes changed and previews again`.
  - `offline the Text chip is disabled with the needs-a-connection title`.
- [ ] **Step 2: Run**; fail.
- [ ] **Step 3: Implement.** "In:" select with the open note's vault (default), its folder, and the other vaults. Success toast: "Replaced 12 in 4 notes".
- [ ] **Step 4: Run** web tests and build; pass.
- [ ] **Step 5: Commit** — "Find and replace across a vault from the search sheet".

### Task 7: Documentation

**Files:** `README.md` (the feature list / shortcuts, where the README describes editing and `replace`), `docs/concept.md` line on `replace` (§ tools table: "a literal change" → "a literal or regex change").

- [ ] **Step 1:** Update both in the surrounding voice.
- [ ] **Step 2: Commit** — "Describe find and replace".
