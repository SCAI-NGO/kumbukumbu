# 0174. A vault's kind shows as a symbol on the right, with a colour beside it

- **Date:** 2026-12-12
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [Vault kinds: colour, symbol and grouping](../superpowers/specs/2026-12-12-vault-kinds-colour-and-grouping-design.md)

## Context

With mount vaults (Wikipedia in 1.1.0, then Zotero and WebDAV) and organisation vaults (2.0.0), a vault list holds up to
six kinds. The emoji on the left is the person's own and says nothing about the kind.

## Decision

Each kind other than her own vault has a symbol on the right of its name and a colour token per scheme; her own vaults
carry neither, and one she shares shows a muted people symbol without a colour. The switcher groups the vaults
Favourites · Yours · Drives (WebDAV) · Sources (Wikipedia, Zotero) · Organisation · Shared with you. The colours are
provisional; the model and the grouping are not.

## Why

Marking only what differs keeps the norm quiet and keeps the kinds' colours away from each scheme's accent. A symbol
beside every colour meets WCAG 1.4.1 and tells the kinds apart in Favourites, where no heading does. WebDAV mounts are
a group of their own, not sources, because they are used like ordinary vaults and come 0..n, while a web source is
0..1 and read-only. Rejected: the emoji slot for the kind (it is the person's), a colour on every vault, one colour for
all mounts.

## Consequences

Every new vault kind needs a symbol, a token in all schemes and a place in the group order. Amber, yellow and red stay
reserved for discreet vaults and warnings.
