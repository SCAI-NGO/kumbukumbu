# 0060. The server fetches only from sites a person allowed, with that person's own keys

- **Date:** 2026-11-30
- **Status:** Accepted; superseded in part by [0071](0071-a-persons-fetch-sites-open-only-with-her-own-credentials.md) where the sites are sealed under the curl key
- **Decided by:** Chris, with Claude
- **Spec:** [Named sources and `sh curl`](../superpowers/specs/2026-11-30-named-sources-and-curl-design.md)

## Context

Agents should pull data (CSV, JSON, Grafana exports) into a vault without it passing through the model, through an `sh curl` command. That makes the server fetch from addresses an agent names, on a multi-tenant instance, with API keys it injects. An agent may be steered by a prompt injection, and it writes notes, so nothing an agent can write is a boundary.

## Decision

`curl` connects only to hosts that the person whose agent runs it entered by hand in their settings ("Sites your agents may fetch from"), or, where the admin allows it (`KUMBU_CURL_ANY_HOST`) and the person turned it on, to any public host without keys. A site may carry headers (name, prefix, value), sealed under a server key kept outside the database (the server is the proxy, as in Claude Code on the web), write-only, sent only to that site's hosts and path prefixes, re-decided at every redirect hop. Keys and sites belong to a person, never to a vault: a named source (a note with `type: source`) is a name for a URL, never a permission, and runs with the runner's own sites. Every connection goes to a public address the server resolved and checked itself (`Net/PublicAddresses.cs`). Every fetch is logged per vault in an append-only log, kept 90 days, with deleted accounts redacted. Only the person's sessions and the apps they gave "May fetch from the web" (a permission per app, off by default, switchable at any time) can use them. The feature is off by default (`KUMBU_CURL`).

Where a fetch is refused for a host not allowed, the answer names the host and links to the settings form, pre-filled; the person only confirms. This is a pattern for every such refusal from now on: the error is the way in.

## Why

- Least privilege (Chris: "alles andere wäre von uns wirklich unverantwortlich"): only a human in the UI can widen what the server reaches, so an injected agent can't reach or send data anywhere its person hadn't already allowed.
- Per person, for audit (Chris: "wer ruft jeden Tag 100× die Daten von dem Gerät in der Halle ab?"): every fetch is one person's, with one key; nobody spends another member's quota.
- The fetch log in the database, not as a note: a note can be edited by members and would flood its history at 100 fetches a day; an audit log must not be changeable. A deliberate exception to "note first".
- The server as proxy (Chris: "so wie Claude Code das macht"): agents' credentials never hold the user key, and per-app key slots would have made every connected app connect again. The price is stated plainly: whoever holds the database and the server key, the operator included, can read every person's keys.
- Lost: per-app slots now (every app reconnected; planned for 1.0.0); sources as permissions (agents write notes); per-vault keys (no attribution, shared quotas, a copy under the vault key that every member's credential opens); any public host by default (an open egress for injected agents); keys in URLs (they end up in logs and contexts); OAuth (deferred to 1.0.0).

## Consequences

- A person adds a site once before their agent can fetch from it; the pre-filled link keeps that to one click. An app gets "May fetch from the web" with one switch; its refusal links there.
- In a shared vault the same source works for one member and sends another to their settings.
- The server's network reach is the union of what its people allowed, never its own network: the address checks are a promise `security-architecture.md` keeps and the pre-release audit checks.
- Allowing a site trusts it with whatever an agent may put into a URL; the settings say so.
- The docs, `security-architecture.md` and the 0.8.0 release notes say that the operator can read the keys, and that 1.0.0 changes it (Chris, 2026-11-30).
- Future, **1.0.0:** a fetch key per person with slots under the user key and per app, so keys are unreadable at rest without a person's credential; the preview's sites are sealed again at the next sign-in, apps connect once more. That change gets its own record superseding this one's storage part.
- Future: OAuth for sources (1.0.0); refresh intervals for named sources (2.x); other methods only with a new record.
