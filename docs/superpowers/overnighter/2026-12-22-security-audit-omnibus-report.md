# Security review of the 1.1.0 omnibus

Run of 2026-12-22 on `development/1.1.0` at `e79ba57d`, asked for by the maintainer after the features planned for 1.2.0 were merged into 1.1.0, with every finding fixed in the same run. In scope was everything merged since the [review of 2026-12-17](2026-12-17-security-audit-report.md) (from `39d8a8af`): writing to drives, embedding limits, the AI actions in depth, facts on Wikipedia articles, links across vaults, the Wikipedia leftovers, background jobs, describing an image, and notes from a PDF. Two changes merged after that were reviewed on the same day: links between two notes that both moved (`8b448118`), and deciding several of an agent's changes at once (`16182f41`).

This report is public. Its findings are named here by id and severity only; the details are with the maintainer.

## How it was reviewed

- The changes were read by area against `docs/security-architecture.md`, the ADRs and the specs, by code trace. Every finding was confirmed by a failing test before it was fixed.
- **Isolation between accounts.** Every route, shell command and MCP tool was asked with another person's ids, paths and keys, as a stranger and as a former member, by session, API key, an app's token and the console. Nothing of the owner's was answered or changed. The questions stay as a test that runs in CI ([ADR 0223](../../adr/0223-every-route-command-and-tool-is-tested-against-another-account.md)): a new route, command or tool without a row in it fails the build.
- **Changes meeting on a drive.** Every kind of write to a drive ran with someone else's change before every single request to the server, and behind gateways that answer with an error to a request they carried out. Nothing was lost in any order. These stay as tests, too.
- Independent reviewers read the fixes and the isolation test, the later ones once more; what they found was worked in before the merge.
- Advisory lookups: `pnpm audit` at the root and in `pdf/`, and `dotnet list package --vulnerable --include-transitive`: none.
- Blue team only: no exploit code, nothing against a live host.
- The review ran on Opus.

## Counts per severity

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 0 |
| Medium | 2 |
| Low | 7 |

S11-10 and S11-11 (Medium) and L11-15 to L11-21 (Low), all fixed.

## What was not reached

The browser side of the new features was read, not driven in a browser by this review; the end-to-end suite ran on the pull request. The real Nextcloud answered in CI, for the refusals that writing relies on; the orders above ran against the test server.
