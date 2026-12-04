# 0073. The access feed holds the owner's side

- **Date:** 2026-12-04
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [UX package: menus, dialogs, History hub](../superpowers/specs/2026-12-04-ux-package-design.md), §11.6, "Decisions in the build (PR 17)"

## Context

`GET /api/vault-events` listed only what happened to her as a member of other people's vaults. Me › Access history and the History hub's Access tab of 0.9.0 read that feed, so for every vault of her own they would have stayed empty, although who accepted an invitation, who left and who was removed are exactly what an owner wants to see there, and only she sees them.

## Decision

For her own vaults the session shows, the feed also carries the access events: who accepted an invitation, whom she confirmed, whose role she changed, whom she removed and who left, in her words and named by the vault's name. Invitations made, withdrawn, declined or expired stay out, as they gave nobody access; they remain in the vault's Activity. The response's shape, the newest-100 limit and the hiding of discreet vaults stay as they were; there is no new route.

## Why

- One feed for one list: Me › Access history shows it whole, the hub filters it to its vault in the browser.
- Lost: a second endpoint per vault (two requests and two caches for the same rows); reading the vault's Activity (it holds every write, so access would drown, and it pages differently).

## Consequences

- A client of the feed now sees owner-side events beside member-side ones; both keep the same fields, so a client that only shows the sentences needs nothing new.
- What counts as an access event is kept in one place, `VaultEvents.OfOwnerAccessAsync`, and has to follow when sharing gains a new kind of event.
