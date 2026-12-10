# 0160. An import filter's escape meets a server that is not dumpable, in a container without capabilities

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Chris, on Claude's recommendation (finding S10-07 of the 2026-12-10 security audit)
- **Spec:** [Import filters](../superpowers/specs/2026-12-07-import-filters-design.md); ADR 0087

## Context

ADR 0087 runs import filters in Deno as a child of the server and says that an escape from Deno "finds no secret in the environment". That holds for Deno's own environment, which is cleared, but not for the server's: a child of the same user may read the server's environment and, where the kernel allows it, its memory, through `/proc`. The server's environment holds its secrets (`Kumbu__*`), its memory the unlocked keys of active sessions. The `kumbu` service in `compose.yaml` also kept Docker's default capabilities, unlike the PDF sidecar.

## Decision

- At start, before anything else, the server makes its process not dumpable on Linux (`prctl(PR_SET_DUMPABLE, 0)`, `ProcessHardening.cs`). Another process of the same user can then neither read `/proc/<pid>/environ` or `/proc/<pid>/mem` nor attach to it.
- The `kumbu` service drops every capability (`cap_drop: [ALL]`) and may gain none (`no-new-privileges`). It listens on 8080 and needs none.
- What an escape still reaches is said as it is, replacing ADR 0087's sentence (below). Filters stay off by default.

This supersedes ADR 0087 in its statement of what an escape reaches.

## Why

- **The one call closes the secrets and the keys:** the environment and the memory are what an escape couldn't otherwise get without breaking the kernel too; a flag at start costs nothing at run time. Deno, started with `execve`, is dumpable again on its own and unaffected.
- **Capabilities:** a process without them can't use what Docker grants by default (raw sockets, changing file owners, `setuid` binaries), so an escape gains nothing by them.
- Lost, for 1.0.0: running filters in a sidecar container without secrets, like the PDF sidecar. It is the real boundary, and the step before strangers share a server, with the VM or gVisor boundary ADR 0087 names; it costs a new service, its protocol and its image, for a feature that is off by default.

## Consequences

- **What an escape still reaches**, as the server's user: the server's files, `/data` included (with the curl key it generates), the mounted folders, and the network, MongoDB included, which by default has no password (`KUMBU_MONGO_PASSWORD` sets one). Hence still off by default, and the operator who turns filters on should set MongoDB's password.
- The server writes no core dump when it crashes, and a debugger must run as root to attach. `dotnet-dump` and `dotnet-counters` use the runtime's diagnostic socket and still work.
- Root in the container (`docker exec`) still reads everything, as it always could.
