# 0224. A link that came from another vault brings no file along, and is not mended back home

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Claude (security review of 1.1.0), for Chris to confirm
- **Spec:** [Links across vaults](../superpowers/specs/2026-12-22-links-across-vaults-design.md), open call 3

## Context

A note that goes to another vault brings the files it links to (ADR 0103), and its links to notes hold again once those
notes are there too (ADR 0221). A note can go on from there, or back. Its links were then read as if they had been written
in the vault it was passing through, whoever wrote them and wherever.

## Decision

- **Files come along only for links of the vault the note leaves**: written there, or taken along out of it earlier. The file of any other link stays, and the link is counted among those left behind.
- **Back in the vault it was written in, a link means what it meant there**: it is mended if that note moved, and stays as written otherwise, whatever it led to in between. In a third vault it is mended by where it led on the way, as any other.
- **What is known of a link stays with it**: when its text is rewritten, when it moves on together with what it leads to, and in a copy (`cp`), within a vault and into another. So a copy's links are mended, too, once their notes follow; ADR 0221 had a copy take nothing along.
- A record is bounded (a thousand links) and says when it had to leave some out. Of a link it has nothing about then, it isn't known where it was written, so it brings nothing and isn't mended.

## Why

- Whoever writes a link decides what a move takes along. That is right for someone who reads the vault the file is in, and for nobody else.
- Rejected: asking before every move. The usual one, a note from the vault it was written in, needs no question.
- Rejected: never mending such a link anywhere. A note made in the wrong vault, whose links were meant for the right one, would lose them on its next move.

## Consequences

- A note made in the wrong vault with a link to a file of the right one shows the file once it is there, and leaves it behind when it moves on. The answer says so; the file can be moved by hand.
- While a note is in a vault, its links are kept up there as all others: a rename of what they lead to rewrites them, and the text goes with the note.
- Text pasted by hand, or a link that a client rewrites itself after a rename (Obsidian does), has no record: it is of the vault it was pasted in. So is a note that a checkpoint brings back after it was deleted.
- A file that is in both vaults with the same bytes counts as each vault's own.
