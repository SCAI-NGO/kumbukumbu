# 0067. A source someone else wrote runs only once the person running it confirmed that version

- **Date:** 2026-11-30
- **Status:** Accepted
- **Decided by:** Chris, on the 0.8.0 security audit's recommendation (D5)
- **Spec:** [Named sources and `sh curl`](../superpowers/specs/2026-11-30-named-sources-and-curl-design.md)

## Context

A named source is a note, and ADR 0060 made it a name for a URL, never a permission: it runs with the sites and keys of whoever runs it. In a shared vault, though, a member with write access can write or change a source that another member's agent then runs, with that member's keys, into a target the writer chose. The URL still has to match one of the runner's sites, but the writer picks the path, the parameters' places and where the body goes, and the runner's agent is told nothing.

## Decision

A source last changed by another user fetches for an API key or a connection only once the person running it has confirmed that version. The refusal names the source, the host and path it fetches and where the body goes, and links to Settings → Fetching from the web with the source filled in; the page shows the host largest, and confirming needs the password window. The confirmation is a keyed digest of the source's path and content on the person's user document (the latest 200), so any later change by someone else asks again; her own edits need none. The person's own session is not asked. A source's own `target` must lie in the source's vault; writing elsewhere takes `-o`. `curl inspect` and a fetch through such a source carry a line that another user last wrote it and what it fetches.

## Why

- The writer of a shared note is the one party the runner's keys must not serve unseen; asking once per version keeps sources useful in a shared vault while the person sees exactly what her keys go to.
- The error is the way in (ADR 0060): the refusal links to a filled-in form, the security-relevant value (the host) is the largest thing on it, and the person only confirms.
- Lost: sources only from the runner's own notes (shared sources were the point in a team vault); a confirmation per source regardless of version (a later edit would ride on it); a mark alone (an injected agent reads past it).

## Consequences

- A member who uses another's source confirms it once, and again after each change by someone else.
- A digest per version is kept per person, keyed, so the user document shows no paths; at 200 the oldest falls out and is asked again.
- A source can't write into another vault by its own `target`; an agent that wants that says `-o`, which is checked as every target is.
