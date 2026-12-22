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

- **A note takes along where it came from**, sealed in its own record: the places it lay at in other vaults, and for each link to a note it left behind, the text of the link and the note it led to.
- **A move into another vault mends by it, in both orders**: the moved note's links to notes that went there earlier, and the links of notes there to the one that comes now. Only links that lead nowhere are touched; each mended note keeps its version before.
- **It is never shown**, to nobody, and no answer is made from it but the mended link.
- **Only links that came along count.** One written later isn't looked up in the other vault's old folders.
- Nothing is chosen between two notes that lay at the same place one after the other. A copy (`cp`) takes nothing along.

## Why

- In the note's own record it follows every later move, rename, trash and new key, with nothing to keep in step, and it doesn't expire: the second note may follow after months.
- Rejected: the move records. They are listed in the history, belong to one vault and end after 30 days.
- Rejected: turning the links left behind into web addresses. It writes into notes nobody touched, and they would have to be turned back later.
- Were later links looked up as well, someone who reads only the new vault could write guesses at the old one's folders into a note, and a mended link would confirm one (ADR 0216).

## Consequences

- A vault's sealed records hold the ids and paths of other vaults its notes came from. Whoever has the vault's key and the database could read them; the server shows them to nobody.
- Notes moved before this version took nothing along: they are found by name only, as before.
- Files have no such record: they come along with the note that links to them.
