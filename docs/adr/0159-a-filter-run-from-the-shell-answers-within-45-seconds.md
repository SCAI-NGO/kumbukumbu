# 0159. A filter run from the shell answers within 45 seconds

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Chris (maintainer)
- **Spec:** [import filters design](../superpowers/specs/2026-12-07-import-filters-design.md) §7; amends [0087](0087-import-filters-run-in-pyodide-on-the-server.md)

## Context

The vibe coding probe of 1.0.0-pre.9 ran a filter of about 60 s through `filter run` over MCP. The agent read "The operation timed out.": Claude Code gives up on a `tools/call` after 60 s, and the server's log shows the call cancelled at 60.0 s. The filter's own answer, "stopped after 60 s, the limit for a run", would have come later still, as `KUMBU_FILTERS_SECONDS` counts from the process's start, and the wait for a slot (up to 10 s), starting Python (4 s, 16 s with scipy) and, for `curl --filter`, the fetch (up to 30 s) come on top. Once the client has gone, the server's answer reaches no one.

## Decision

A command of the shell that runs a filter (`filter run`, `curl --filter` or a source's filter) answers within 45 s of wall-clock time from the moment the command came in, fetching, waiting for a slot and starting Python included. At 45 s the run is stopped (its process killed) and the command answers "deadband stopped after 45 s, the limit for a command that runs a filter, waiting for the server and starting Python included". The limit is fixed, not a setting: it follows from the clients, not from the server's resources. `KUMBU_FILTERS_SECONDS` stays the run's own limit, from the process's start, and still applies where it is lower.

Update from source in the web app keeps `KUMBU_FILTERS_SECONDS` alone.

## Why

- **The answer must arrive.** 45 s leaves 15 s before the 60 s most MCP clients allow, for the kill, the answer and the way back; an agent reads why the run stopped and can make it faster, instead of guessing at a timeout.
- **From the command's start**, because that is the clock the client runs: a limit from the process's start can't promise anything about it.
- **Not in the web app:** a person waiting on Update from source has no client that gives up at 60 s (the browser's request has no timeout, and the Traefik setup none for responses), and a filter with scipy starts in about 16 s, so 45 s all told would take a third of the time from slow filters for no gain.
- Lost: lowering `KUMBU_FILTERS_SECONDS` to 45 (still counts from the process's start, so slot wait and fetch could pass 60 s, and it would cut the web app too); a configurable shell limit (no operator can know her users' clients better than the 60 s they share; one number fewer to explain); answering early with a "still running" and the output later (MCP has no such answer for a tool call).

## Consequences

- The deadline lives in `FilterRun` (Kumbu.Core), by the shell's `TimeProvider`, so tests drive it with a fake clock and a runner that waits; the runner kills its process when the token ends, as it did when a client went away.
- Over the shell, a filter gets less time when the fetch before it was slow; the answer names the 45 s, not the run's own seconds.
- If MCP clients change their limit, this number follows in a new record.
