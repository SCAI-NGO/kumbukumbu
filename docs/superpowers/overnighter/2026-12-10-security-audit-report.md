# Security review of 1.0.0 before its release

Run of 2026-12-10 on `master` at `ca8ea86c`, asked for by the maintainer as a full review of `master` before 1.0.0. Everything since `v0.8.0`, the last scoped review, counted as new; older code in each area was in scope too. Nothing was fixed, merged, tagged or deployed; this pull request adds only this report.

This report is public. Its findings are named here by id and severity only; the details are with the maintainer. When the report was written none was fixed yet. Since then every finding has been fixed or settled by a decision, the same day, in #617, #619 and #621 (see the table below). The fixes ship with 1.0.0 (first in `v1.0.0-pre.10`); 0.9.0 doesn't have them.

## How it was reviewed

- Seven first reviewers, one per area, each checking the code against `docs/security-architecture.md`, the ADRs and the specs, with evidence by code trace (`path:line`):
  1. who a caller is: accounts, sessions, two-factor sign-in and step-up, invitations, access requests, the OAuth server with CIMD and `private_key_jwt`;
  2. sealing, keys and membership: hybrid member and fetch slots, vault and account re-keying, published notes with expiry and reader password, copying across vaults, the read-only and Not for AI marks;
  3. the MCP and agent tool surface and the REST and WebDAV routes: rights between vaults and members, discreet vaults, the commands new since 0.8.0;
  4. code that runs or fetches: curl and its SSRF guards, the Deno and Pyodide import filters, Python in the browser, voice, citations, the container;
  5. the browser: Markdown, maths, Mermaid, inline SVG, charts, Jupyter, Word export, the reader page, the CSP, the service worker, the share target;
  6. and 7. a second round on what the first five recorded as not reached, server and browser.
- Every finding of Medium or higher was re-read at its lines by the controller before it was counted.
- Advisory lookups: `pnpm audit` at the root (web app and Eidolon core, 532 packages), `pnpm -C pdf audit --ignore-workspace` and `dotnet list package --vulnerable --include-transitive`: no known vulnerability. Base images are pinned by digest; the workflows pass event data through `env:` and set their permissions.
- Blue team only: no exploit code, nothing against a live host. No test ran against MongoDB or in a browser; every point rests on a code trace, and the fix run's tests are the proof.
- The review ran on Opus; the specialist model named for security reviews wasn't available.

## Counts per severity

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 0 |
| Medium | 8 |
| Low | 18 |

Five of them needed a decision from the maintainer before they were fixed. The maintainer took all five on 2026-12-10.

| Id | Severity | Status |
|---|---|---|
| S10-01 | Medium | Fixed in #617 |
| S10-02 | Medium | Fixed in #617 |
| S10-03 | Medium | Fixed in #619 |
| S10-04 | Medium | Fixed in #621, after a decision (ADR 0162) |
| S10-05 | Medium | Fixed in #617 |
| S10-06 | Medium | Fixed in #617 |
| S10-07 | Medium | Fixed in #621, after a decision (ADR 0160) |
| S10-08 | Medium | Accepted as designed and documented in #621 (ADR 0161) |
| L10-01 | Low | Fixed in #617 |
| L10-02 | Low | Fixed in #617 |
| L10-03 | Low | Fixed in #621, after a decision |
| L10-04 | Low | Fixed in #617 |
| L10-05 | Low | Fixed in #621, after a decision |
| L10-06 | Low | Fixed in #617 |
| L10-07 | Low | Fixed in #617 |
| L10-08 | Low | Fixed in #617 |
| L10-09 | Low | Fixed in #617 |
| L10-10 | Low | Fixed in #617 |
| L10-11 | Low | Fixed in #617 |
| L10-12 | Low | Fixed in #617 |
| L10-13 | Low | Fixed in #617 |
| L10-14 | Low | Fixed in #617 |
| L10-15 | Low | Fixed in #617 |
| L10-16 | Low | Fixed in #617 |
| L10-17 | Low | Fixed in #617 |
| L10-18 | Low | Fixed in #617 |

## What was not reached

A few internals were read only in part (parts of the re-keying passes, the engine side of copying across vaults for per-note marks, some browser pages); the confidential file lists them for the next review.
