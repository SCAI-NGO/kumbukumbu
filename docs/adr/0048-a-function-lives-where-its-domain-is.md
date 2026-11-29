# 0048. A function lives where its domain is; frequency only shortens the way

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decided by:** Chris (maintainer)
- **Spec:** the main menu brief, in the pull request that brings the Me window

## Context

The drawer's account menu had grown to about ten flat entries: What's on, Skills, Access, Published, Settings, Console, Admin, Sign out, and Callouts waiting for its place. Every attempt to group them failed because two axes were mixed: the domain a function belongs to (what is the person's own, configuration, the system) and how often it is used. Grouped by domain, What's on, used every day, went out of sight; grouped by frequency, the rest became an "Extras" bucket that read as a random mix, because it was one.

## Decision

Every function has exactly one home, chosen by its domain. A function used often may get a shortcut that opens its home on the right tab; a shortcut is not a second home. A group that could only be called "Extras", "More" or "Misc" is not made: frequency is said by position and size, not by a label.

So the menu holds What's on (a shortcut to Me → What's on), Me … (What's on, Published, Callouts), Settings … (Skills, Access and, for admins, Admin among its tabs) and, below a divider and without a heading, Console and Sign out. Me and Settings are the same kind of window, one component with a tab per address.

## Why

Two axes in one list can't both be honoured; giving each its own means (the home for domain, the way there for frequency) honours both. A home per function keeps a single answer to "where is X?", which a second home or a bucket would blur. One window component for Me and Settings means one way to move, close and come back, and no second layout to keep in step.

## Consequences

- A new function first finds its domain: the person's own (Me), configuration (Settings), or the system (Settings → Admin). Only then may frequency earn it a shortcut in the menu.
- Older addresses (`/whats-on`, `/published`, `/callouts`, `/admin/…`) lead to the tab that is their home now, so links and bookmarks keep working.
- Admin is a tab of Settings shown to admins only, in the warning colour, so its territory shows at a glance.
