# 0197. A capability configured in the environment is locked in the admin page

- **Date:** 2026-12-13
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [External providers in the admin page](../superpowers/specs/2026-12-13-external-providers-admin-design.md)

## Context

Installations configure embeddings (`KUMBU_OLLAMA_URL`, `Kumbu:Embeddings:*`) and voice (`KUMBU_VOICE_*`) in `.env`
today, and must keep working 1:1 when the admin page arrives.

## Decision

If any variable of a capability's legacy family is set, that capability is **locked** on the page, which says "already
handled … on the instance installation level", and it behaves exactly as in 1.0.x, allowances included. Embeddings: the
Ollama URL, any configured provider, a default other than `internal`, or BYOK on. Reading aloud and dictation:
`KUMBU_VOICE=true`. AI actions have no released configuration and are never locked.

## Why

One source per capability, never a merge of two: merging would raise questions of precedence nobody needs, and the lock
is the simplest guarantee that nothing changes for an installation that doesn't move.

## Consequences

Moving to the page means removing the variables and restarting. People's own keys saved under the legacy BYOK switches
carry over as own keys of the matching provider type.
