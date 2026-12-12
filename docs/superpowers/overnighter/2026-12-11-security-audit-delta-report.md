# Security review of 1.0.0: what changed since the review of 2026-12-10

Run of 2026-12-11 on `master` at `3812a1c`, asked for by the maintainer before `v1.0.0-pre.12` and the release. The review of 2026-12-10 ran on `ca8ea86c` ([its report](2026-12-10-security-audit-report.md)); this one covers the thirteen merges since, about 3,900 changed lines in 228 files: the fixes of that review (#617, #619, #621), the fixes of the 1.0.0-pre.10 hand tests (#631, #647), filter runs from the shell (#618, #645), pasted paths in the shell (#643), and, at a glance, #620, #622, #623 and #641. #649 was merged while the run was under way (`master` moved to `531acde`): its change, the invitation e-mail's text in the web app, was read as well and gave no finding; the test runs stayed on `3812a1c`. Code from before `ca8ea86c` was in scope only where a change here alters how it behaves. Nothing was fixed, merged, tagged or deployed; this pull request adds only this report.

This report is public. Its findings are named here by id and severity only; the details, with the tests that show them, are with the maintainer.

## How it was reviewed

- One reviewer, on the specialist model named for security reviews, read the whole change line by line against `docs/security-architecture.md`, the last report and the ADRs the changes cite (0153, 0155, 0157 to 0164, 0167), then followed each point that stood out into the code around it.
- The first question for #617, #619 and #621 was whether each finding of the last review is closed, with no way round it and nothing broken beside it. The details of those findings weren't at hand in this session, so each fix was judged against its own description and its ADR.
- A finding of Medium or higher counts only with a test that shows it. The one here has two, run against a real MongoDB; a Low was measured in a browser; the other Low rests on a code trace.
- Both test suites and the advisory lookups ran on `3812a1c`: see "Test runs" below.
- Blue team only: our own code, on a throwaway database in the session's container; nothing against a live host, staging or production.

## Counts per severity

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 0 |
| Medium | 1 |
| Low | 2 |

| Id | Severity | Where | Status |
|---|---|---|---|
| S10d-01 | Medium | A fix of the last review that doesn't hold in one case | Open; needs a decision before it is fixed |
| L10d-01 | Low | A fix of the last review that leaves a neighbouring case out | Open |
| L10d-02 | Low | A change since the last review | Open |

Four notes without an id (nothing to exploit, or accepted by an ADR already) are in the details.

## The fixes of the last review

Of the 26 findings of 2026-12-10, the fixes of 23 read as closed and the one accepted as designed (S10-08) is documented as decided. One Medium's fix doesn't hold for one kind of caller (S10d-01), and one Low's fix covers the case it was found with but not a neighbouring one (L10d-01). No fix was found to break something beside it.

## The changes since

- **Checkpoints and Not for AI (#631, ADR 0164):** an agent's checkpoint now holds the files hidden from her; every read of hers stays filtered: listing, reading, downloading, `diff`, restore and the "created since" answer. Nothing found beyond the limits ADR 0153 names.
- **The SVG placeholder (#631):** the count now follows `<use>` and `<feImage>` as the browser resolves them, and a nested drawing is refused wherever a file would be shown as an image.
- **The hand-off dialog's requester (#631, #647):** the dialog and `handoff ls` say what the server decides. Nothing found.
- **Filter runs from the shell (#618, #645):** the 45-second limit stops the run and frees its slot; stderr is drained and capped; the runner's limits are unchanged and V8's own caps were added. Nothing found; one note.
- **Pasted paths (#643, ADR 0167):** every lookup goes through the caller's own store, so a pasted path reaches nothing the caller couldn't read: no other vault, no hidden vault, no Not for AI file; only reading commands are run again, changing ones get a suggestion.
- **`/oauth/token` and `zotero:` links (#647):** the token endpoint gives the fixed reasons `/oauth/authorize` already gave; a refused link shows as text. Nothing found.
- **UI and docs (#641, #620, #622, #623):** nothing found. The image workflow's new tag logic takes the tag through `env:` and matches it against a fixed pattern.

## Test runs

- `pnpm -C web test --run`: 446 files, 7,325 tests, all passed.
- `dotnet test --solution Kumbu.slnx`: 9,915 tests: 9,803 passed, 109 skipped (no embedding model, tokenizer or Deno here), 3 failed. `Kumbu.Server.Tests` passed whole. The three failures are one timing test of `Kumbu.Core.Tests` (`LinkParserCostTests`, a 500 ms bound) that ran while the machine was loaded with the other runs; run alone three times afterwards, the class passed each time (14 of 14). Its code is not part of the changes reviewed. Run in a container with OpenSSL 3.5, which ML-KEM needs; CI ran the same suite green on `3812a1c` and on `531acde`.
- `pnpm audit` at the root, `pnpm -C pdf audit --ignore-workspace` and `dotnet list package --vulnerable --include-transitive`: no known vulnerability.

## What was not reached

- Nothing ran against a real Deno with Pyodide: the import filter's new V8 flags and stderr handling were read, and the tests that need Deno skip in this environment.
- The browser side was read and unit-tested, not driven in a browser, but for the one measurement.
- The details of the last review's findings weren't at hand; see above.
