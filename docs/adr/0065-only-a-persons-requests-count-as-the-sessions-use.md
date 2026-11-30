# 0065. Only a person's requests count as the session's use

- **Date:** 2026-11-28 (recorded 2026-11-30, with the release it was owed to having passed)
- **Status:** Accepted
- **Decided by:** the maintainer (the rule, for the fixes of 0.7.0-pre.5, round 2: S7-23 of the 0.7.0 security review); the details by that run
- **Spec:** [fixes of 0.7.0-pre.5, round 2](../superpowers/specs/2026-11-28-fixes-0-7-0-pre-5-round-2-design.md), §2.4

## Context

A session's idle limit and, for a remembered session, the time its guarded actions go without the password (the normal window) are both measured from the session's last use. The web app sends many requests by itself: refetches after a socket reconnect, on focus and on an interval, the offline engines' uploads, the discreet vaults' resends. If those count, the limits measure the tab, not the person: a tab nobody touches keeps its session, and its guarded actions, going for ever.

## Decision

A session's request counts as its use only when it is a person's (`src/Kumbu.Server/Auth/CallerMiddleware.cs`, `CountsAsUse`):

- never for an endpoint marked as background, or a request the web app sends with `Kumbu-Background: 1`;
- otherwise for a write from Kumbu²'s own pages, a read the web app marks with `Kumbu-Use: 1`, or a navigation the browser marks as the person's (`Sec-Fetch-User: ?1`).

The web app marks a request as the person's when it starts within 30 seconds of the person's own input in the tab: a trusted pointer, key, touch or wheel event, back and forward, or the page's load (`web/src/api/use.ts`). API keys and connections keep their own rule.

## Why

- The limits exist for a device left with Kumbu² open: what moves them must be something a person did there.
- Marking automatic requests as background on the server alone can't tell a reconnect's vault list from a person opening it, so the client's word is needed either way.
- Marking by the time since input, rather than at each call site, leaves no read a person makes unmarked when a call site forgets to say so, which would sign a reader out after half an hour.

## Consequences

- A tab nobody touches no longer keeps its session or its normal window open; the person's reading and writing do, as before.
- New automatic requests the app adds must say they are background if they write.
- Endpoints marked as background (the open note's version, the board, the calendar) never count, even when a person reads only them.
- The headers are the web app's word, not a proof: a page of the app's own origin could send them. They decide only when the person's own session ends, never what it may do.
