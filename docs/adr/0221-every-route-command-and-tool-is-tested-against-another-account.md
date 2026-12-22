# 0221. Every route, command and tool is tested against another account

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** the maintainer (the matrix, and that a missing entry fails the build), Claude (its shape)
- **Spec:** none; asked for in the brief for the audit of 1.1.0

## Context

Two accounts that share nothing must see nothing of each other. The server has some 400 routes, 50 shell commands and six MCP
tools, and gains more with every version. Each has its own tests, but whether another account's ids, paths and names are refused
was tested where someone thought of it. What looks across vaults or remembers an answer (search, tags, the graph, the
calendar, jobs, caches) is where such a hole would hide, and a share that was just revoked is when.

## Decision

`IsolationMatrix` in the server's tests has a row for every route, shell command and MCP tool, and says what it answers to
another account. `IsolationMatrixTests` sets up one account that owns a thing of every kind, asks every row as a stranger and
as a former member whose share was revoked after use, and requires:

- something of the owner's is answered exactly as something of the same shape that doesn't exist;
- what spans the caller's own vaults holds none of the owner's words, names or ids;
- no document of the owner's in the database changes;
- the owner gets another answer to the same request, so that a row that looks at nothing fails too.

A route, command or tool without a row fails the build. A row without a request says why and which test covers it.

## Why

A report of an audit is true for the day it was written; the matrix holds for what comes later. Comparing with something that
doesn't exist finds a refusal that gives away that the thing is there, which a list of expected status codes would not.
The list is written by hand rather than derived from the routes: whoever adds a route has to say whose things it reaches.

## Consequences

A new route, command or tool needs a row, often with a new thing of its kind in `IsolationWorld`. The test takes about a
minute. It compares answers, not how long they take.
