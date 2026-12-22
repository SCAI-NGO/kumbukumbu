# 0221. Links between two notes hold again once both have moved to another vault

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris (links left behind stay as written, and work again once the other note follows), Claude (the rest)
- **Spec:** [Links across vaults](../superpowers/specs/2026-12-22-links-across-vaults-design.md), open call 3

## Context

A note moved to another vault leaves the links to it behind as they were written, and they lead nowhere (ADR 0103). The
usual reason for such a move is a note made in the wrong vault, and the notes around it follow one by one. A link by name
(`[[plan]]`) then worked again by itself; one with a folder (`[Plan](/Projects/plan.md)`, the form agents are told to
write) only if the note had kept its folder.

## Decision

- **A note keeps where it lay before**, sealed in its own record: its last ten places, each with the time it lay there. The store writes it at every move and restore, whoever makes it: `mv`, a checkpoint, a revert, the trash. Moving to another vault, it also takes along its links whose notes stayed behind: the link as written, and the note it led to (up to a thousand).
- **A move into another vault mends by it, in both orders**: the moved note's links to notes that are there already, and the links of notes there to the one that comes now. Only links that lead to no note are touched, and a mended note keeps its version before.
- **A place and a time name a note**, so another note that took the old place meanwhile never gets the link, and a rename between the two moves doesn't lose it.
- **It is never shown**, to nobody, and no answer is made from it but the mended link.
- **Only links that came along count.** One written later isn't looked up in the other vault's old folders.
- A copy (`cp`) takes nothing along.

## Why

- In the note's own record it follows every later move, rename, trash and new key, with nothing to keep in step, and it doesn't expire: the second note may follow after months.
- Rejected: the move records. They are listed in the history, belong to one vault and end after 30 days.
- Rejected: turning the links left behind into web addresses. It writes into notes nobody touched, and they would have to be turned back later.
- Were later links looked up as well, someone who reads only the new vault could write guesses at the old one's folders into a note, and a mended link would confirm one (ADR 0216).

## Consequences

- A vault's sealed records hold the ids and paths of other vaults its notes came from. Whoever has the vault's key and the database could read them; the server shows them to nobody.
- Notes moved before this version took nothing along: they are found by name only, as before.
- Where a note of the same name is in the new vault already, a link by name (`[[plan]]`) leads to that one as soon as its note arrives, and stays with it: it leads somewhere, so it isn't touched. If the note it meant moved first, the link is made to lead there.
- Files have no such record: they come along with the note that links to them.
