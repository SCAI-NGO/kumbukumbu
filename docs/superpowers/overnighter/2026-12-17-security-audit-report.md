# Security review of 1.1.0 before its release

Run of 2026-12-17 on `development/1.1.0` at `fc965ebe`, asked for by the maintainer as the review before 1.1.0, with every finding fixed in the same run. Everything since `v1.0.0` was in scope, above all what is new in 1.1.0: external notes (Wikipedia, Zotero) and their outbound requests, AI actions and Admin › External providers, search by meaning and reading aloud from the providers page, WebDAV drives with Nextcloud Login Flow v2, agent write proposals and trust, the account settings record, the share target to a note, and the browser side of all of it. The open points of the pre-release review of 2026-12-12 were checked again and are folded in.

This report is public. Its findings are named here by id and severity only; the details are with the maintainer. Every finding was fixed, or settled by a decision, in the pull requests listed below, all merged into `development/1.1.0` before this report. The fixes ship with 1.1.0; 1.0.x doesn't have the features they concern.

## How it was reviewed

- Six first reviewers, one per area, each checking the code against `docs/security-architecture.md`, the ADRs and the specs, with evidence by code trace (`path:line`):
  1. external notes: Wikipedia and Zotero, their clients, limits and files;
  2. AI actions: prompts, glossaries, budgets, adult mode, reading aloud;
  3. Admin › External providers and search by meaning: sealing of keys and endpoints, the embeddings page;
  4. drives: the WebDAV client, indexing, Nextcloud Login Flow v2;
  5. agents and access: write proposals, trust, the account settings record;
  6. the browser: the share target, local storage, rendering of AI output and external notes.
- Every finding of Medium or higher was re-read at its lines by the controller before it was counted.
- Each fix had a second, independent review of its diff before its merge; what it found was fixed on the same branch.
- Advisory lookups: `pnpm audit` at the root (web app and Eidolon core) and `dotnet list package --vulnerable --include-transitive`: none; `pnpm -C pdf audit --ignore-workspace`: one, in a test-only dependency (L11-14).
- Blue team only: no exploit code, nothing against a live host. Server tests ran against a local MongoDB; CI ran the full suites on each pull request.
- The review ran on Opus; the specialist model named for security reviews wasn't available for this run.

## Counts per severity

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 1 |
| Medium | 8 |
| Low | 14 |

| Id | Severity | Status |
|---|---|---|
| S11-01 | High | Fixed in #723 |
| S11-02 | Medium | Fixed in #725 |
| S11-03 | Medium | Fixed in #724 |
| S11-04 | Medium | Fixed in #726 |
| S11-05 | Medium | Fixed in #726 |
| S11-06 | Medium | Fixed in #727 |
| S11-07 | Medium | Fixed in #727 |
| S11-08 | Medium | Fixed in #723 |
| S11-09 | Medium | Fixed in #723 |
| L11-01 | Low | Fixed in #724 |
| L11-02 | Low | Fixed in #724 |
| L11-03 | Low | Fixed in #724 |
| L11-04 | Low | Fixed in #724 |
| L11-05 | Low | Fixed in #725 |
| L11-06 | Low | Fixed in #725 |
| L11-07 | Low | Fixed in #725 |
| L11-08 | Low | Accepted as a limit and documented in #726 |
| L11-09 | Low | Fixed in #726 |
| L11-10 | Low | Fixed in #727 |
| L11-11 | Low | Fixed in #723 |
| L11-12 | Low | Fixed in #723 |
| L11-13 | Low | Fixed in #722 |
| L11-14 | Low | Fixed in #721 |

Where a finding needed a decision, the run took the reviewer's recommendation and wrote it into the spec with its reason, for the maintainer to look at.

## What was not reached

Memory use per drive answer was estimated, not measured; whether each AI upstream reports its token usage in practice was not tried; a few internals of the AI store and the browser side were read but not driven in a browser. The confidential file lists them for the next review.
