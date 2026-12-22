# Understanding documents: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two AI actions in the file viewer: describe an image, and turn a PDF into notes.

**Architecture:** The part of `AiApi.RunAsync` that picks a model, checks the budget, streams and charges becomes `AiCalls`, used by the note actions, the image description and the PDF job. The PDF job is a hosted service that runs each call in a scope of its own with a caller built from the session's key. Its text is assembled into notes by pure functions in `Kumbu.Core`.

**Tech stack:** C# (.NET 11), MongoDB, React, Vitest, xUnit.

**Spec:** [2026-12-22-understanding-documents-design.md](../specs/2026-12-22-understanding-documents-design.md)

## Global constraints

- British English in code, comments, docs, commits; `// SPDX-License-Identifier: AGPL-3.0-or-later` first; no customer or employer named; no model that wrote the code named.
- Tests first. Nothing of content, names, prompts or keys in logs: ids, counts and exception types only.
- UI strings in all twelve locales of `web/src/i18n/locales`; no money anywhere, only pages and tokens.
- Every new route needs its place in `ChangePathListTests` and, where it writes into a vault, a row in the table of the changes-outside-own-vaults spec.
- Pictures go out at `SizeStep.Medium`; four pages a call; 300 pages a job; levels: describe `balanced`, PDF `quick`.

## Review focus

- A file replaced or marked Not for AI between two calls of a job: the next call must not go out.
- A picture embedded in a table row, a list or a callout: Insert must not break the block.
- Two tabs accepting the same draft at once: one set of notes.
- A model that repeats the open headings or wraps its answer in a code fence: neither ends up in the notes.
- A discreet vault hidden while its job runs or its draft waits: no title, no path, 404.

## Part 1: describe an image (first pull request)

### Task 1: `AiCalls`, vision and pictures in a call

**Files:** create `src/Kumbu.Server/Ai/AiCalls.cs`; modify `Ai/AiApi.cs`, `Ai/LlmProvider.cs`, `Ai/OpenAiCompatibleProvider.cs`, `Ai/ModelRegistry.cs`, `Ai/models.json`, `Ai/LevelResolver.cs`, `Program.cs`; tests `Ai/ModelChoiceTests.cs`, `Ai/OpenAiCompatibleProviderTests.cs`, a payload test for `AnthropicProvider`.

**Produces:**
- `record LlmPart(string? Text = null, byte[]? Picture = null, string? MediaType = null)`; `LlmCall` gains `IReadOnlyList<LlmPart>? Parts = null`: when set, they are the user message in that order in place of `User`.
- `RegistryModel.Vision` (`bool`, JSON `vision`): true for all but Ergo 1.0. A model unknown to the registry has it false.
- `LlmErrors.NoPictures = "no-pictures"`: a 400 on a call with pictures that doesn't speak of length.
- `LevelResolver.Resolve(…, bool vision = false)`: with it, only offers whose model has `Vision` or that are `Endpoint`; an endpoint only by a pin, as today. Reason where only blind models are left: `NoVision = "None of your models for this level can read pictures."`
- `sealed class AiCalls` (scoped or singleton, as its dependencies allow):
  `Task<AiRoute> RouteAsync(User user, AiState state, VaultRules rules, string vaultId, string level, bool vision, CancellationToken ct)`, throwing the `ApiException`s of today's run (409, 429 with `BudgetCode`);
  `record AiRoute(Offer Offer, ILlmProvider Provider, string Key, bool Budgeted, string? Effort)`;
  `IAsyncEnumerable<LlmEvent> StreamAsync(AiRoute route, LlmCall call, string userId, string action, CancellationToken ct)`: strips think blocks, charges and logs in its `finally` exactly as today. A picture counts 1,600 tokens where the charge is an estimate.
- `AiApi.WriteFramesAsync(HttpContext, IAsyncEnumerable<LlmEvent>, CancellationToken)`: events to NDJSON with the thinking throttle.

- [ ] Tests: vision filter (blind pin gives way to Auto; no seeing model gives `NoVision`; endpoint pinned passes; policy still wins as reason); both providers' JSON with a text and a picture part (`image_url` data URL; Anthropic base64 image block); a 400 with pictures is `no-pictures`, one about context length stays `too-long`.
- [ ] Implement; `AiApiTests` stay green unchanged. Commit.

### Task 2: `POST /api/ai/describe`

**Files:** create `src/Kumbu.Core/Ai/DocumentPrompts.cs`, `src/Kumbu.Server/Ai/DescribeApi.cs`, `tests/Kumbu.Server.Tests/Api/DescribeApiTests.cs`; modify `AiApi.MapAiApi`, `ChangePathListTests`, the table (S28 names the route), `AiStore` use of `Remembered["describe"]`.

**Interface:** `record DescribeRequest(string Vault, string Path, string Version, string Level, string Language)`; `DocumentPrompts.Describe(string language, string tag)`. `Language` is a code of the web app's locales, 400 otherwise. Frames as `/run`, `mode: "show"`.

- [ ] Tests: streams and sends one picture and no path or name; 404 none; 409 other version; 403 Not for AI by file and by vault; 400 for a note or PDF; 409 with `NoVision`; adult off 403; budget 429; a drive's image works; API key and agent connection refused (session only); the sidecar down gives 503 with its sentence.
- [ ] Implement. Commit.

### Task 3: the bee in the viewer and the result panel

**Files:** create `web/src/ai/FileBee.tsx`, `web/src/ai/DescribePanel.tsx`, `web/src/ai/describe.ts` (stream state and `withDescription`), tests beside them; modify `attachments/Lightbox.tsx`, `api/paths.ts` (`LightboxState.note?: string`), `note/MarkdownView.tsx` (both places that open the viewer pass the note), `ai/api.ts`, `ai/ResultView.tsx` only where a part is shared, all locales.

**Interface:** `withDescription(note: string, image: string, description: string): { text: string; replaced: boolean } | null`: null when the note doesn't embed the image; matches `![[…]]` and `![](…)` by the file name, outside code fences and frontmatter; inserts below the block (up to the next blank line); replaces a `[!described]` callout that directly follows.

- [ ] Tests: `withDescription` for a paragraph, list, table, callout, code fence, existing callout, sized wikilink, encoded Markdown link, image twice; panel: streams, stop, run again, insert on the version read (a conflict says so), new note with a taken name numbered, only Copy on a drive, in `.zotero` and where she can't write; bee greyed with the reason when Not for AI; no bee without AI actions; Escape closes the panel's menu, not the viewer.
- [ ] Implement as the prototype shows. Commit.

### Task 4: docs and an end-to-end test

- [ ] README's AI actions section, the privacy text where it says what AI actions send, an `web/e2e/ai` spec with the stack's fake provider. Commit. Independent review, fix, pull request with label `e2e`.

## Part 2: notes from a PDF (second pull request)

### Task 5: reading and assembling, pure

**Files:** create `src/Kumbu.Core/Ai/DocumentAssembly.cs`; extend `DocumentPrompts.cs`; test `tests/Kumbu.Core.Tests/Ai/DocumentAssemblyTests.cs`.

**Produces:**
- `record DocumentFigure(string Id, int Page, double X, double Y, double Width, double Height)`, id `p{page}-{n}`; `DocumentPrompts.Pages(tag, openHeadings, tail)`; a figure stands in the text as a line `FIGURE p3-1`.
- `DocumentAssembly.Clean(string answer)`: a fence around the whole goes, repeated open headings go.
- `DocumentAssembly.Join(IReadOnlyList<string> parts)`: a sentence broken between two parts is joined with a space, else a blank line; no join inside a table or fence.
- `DocumentAssembly.OpenHeadings(string text)`, `Tail(string text)` (last 600 characters, from a line start).
- `record DraftNote(string Name, string Text)`, `record Draft(IReadOnlyList<DraftNote> Notes, IReadOnlyList<string> Figures)`; `Build(string text, string title, string source, bool folder, IReadOnlySet<string> knownFigures)`: chapters at the shallowest heading level used at least twice; names `01 Safety`, safe for a path, unique, at most 80 characters; the overview first; a heading keeps its text; an unknown figure's line goes, its callout stays.
- [ ] Tests for each of these with the edge cases named. Commit.

### Task 6: the job

**Files:** create `src/Kumbu.Server/Ai/Documents/{DocumentJobs,DocumentJobRunner,DocumentReader,SessionScope}.cs`; modify `AiStore` (`AiState.DocumentKey`), `Sessions` (`Ended` event), `Accounts/Deletion.cs`, the vault's deletion, `Accounts/UserDocuments.cs`, `Program.cs`; tests `tests/Kumbu.Server.Tests/Ai/DocumentJobTests.cs`.

**Produces:**
- `SessionScope.RunAsync(User user, byte[] userKey, Func<IServiceProvider, Task> work, CancellationToken ct)`: a DI scope with an `HttpContext` of its own that carries a session's `RequestCaller`; refuses when the account is inactive or `userKey` isn't the one in force.
- `DocumentJobs`: `StartAsync`, `GetAsync`, `ListAsync(string userId, byte[] userKey, CancellationToken ct)` for the jobs view, `ResumeAsync`, `DeleteAsync`; states and reasons as the spec's §3.3 (`budget`, `provider`, `restarted`, `signed-out`; `too-large`, `unreadable`, `gone`, `not-for-ai`, `refused`).
- [ ] Tests: the list of the spec's §6 for the job. Commit.

### Task 7: its API and accepting

**Files:** create `src/Kumbu.Server/Ai/Documents/DocumentsApi.cs`; modify the table (S32) and `ChangePathListTests`; tests `Api/DocumentsApiTests.cs`.

- [ ] Tests: start (each refusal), the same PDF twice answers the running one, both forms in `GET`, accept as note and as folder with pictures, names taken, stopped halfway and again, two at once, a read-only vault, 404 for another person, a left and a hidden vault. Implement, plug `ListAsync` into the jobs view if that has merged. Commit.

### Task 8: dialog and page

**Files:** create `web/src/ai/documents/{api.ts,StartDialog.tsx,DocumentPage.tsx}` with tests; modify `FileBee.tsx`, the router, locales; `README.md`, privacy text, `web/e2e/ai`.

- [ ] Tests: page range bounds, the estimate (6,000 tokens a page), progress polled while it runs, each pause and failure with its sentence and way out, one note or folder, folder suggested beyond 30 pages, target folder, saving with progress, discard asks first, Back works. Commit. Independent review, fix, pull request with label `e2e`.
