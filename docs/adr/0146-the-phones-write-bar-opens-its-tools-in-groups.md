# 0146. The phone's Write mode bar opens its tools in groups

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris (maintainer)
- **Spec:** [Grouped Write mode toolbar on phones](../superpowers/specs/2026-12-08-grouped-phone-toolbar-design.md)

## Context

The bar above a phone's keyboard in Write mode held every tool in one row that scrolled sideways. With spell check
added (ADR 0119), its switch and language chip sat past the right edge, and reaching Quote or Insert template took a
swipe each time.

## Decision

On a phone the bar is one row that fits 360 px: Undo, Redo, the groups Format, Blocks and Insert, Dictate, Spell check
and Done as ✓. A group opens its row of tools above the bar and keeps it open until it is tapped again or another group
is; the rows carry the desktop editor toolbar's tools. Spell check is one button whose menu turns it on and sets the
note's languages.

## Why

Every tool is two taps away at most and nothing needs a swipe; a row that stays open lets several formats follow one
another at one tap each, where a menu would close after each. Undo and Redo stay single taps (Chris): they are needed
in the flow of typing. Done as ✓ is what lets the row fit; it keeps the accent fill and its name. The group names are
Chris's; reusing the desktop toolbar's tools keeps the two bars from drifting apart.

## Consequences

The phone bar no longer shows a format's state on its own button while its group is closed: the group button carries
a dot instead. A test or an end-to-end spec that taps a tool on the phone opens its group first. Heading levels 4 to 6
are on the desktop toolbar only.
