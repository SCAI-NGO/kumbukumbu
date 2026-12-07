# 0101. A copy or move into another vault stands on its own there

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (copy, paste and the vault choice in Move; embedded files come along), Claude (the rest)
- **Spec:** [2026-12-07-copy-and-move-across-vaults-design.md](../superpowers/specs/2026-12-07-copy-and-move-across-vaults-design.md)

## Context

Notes are sealed per vault, links never cross a vault (`LinkResolver`), and until now nothing moved or copied a note
between vaults: an agent did it with `cat` and `write`, a person by hand. Chris needed to copy and paste files in the
tree, also across vaults, and to choose the target vault in Rename or move.

## Decision

`cp` (and `POST /api/copy`, Copy and Paste in the tree) copies a note, a file or a folder, within a vault or into
another; `mv` (and `POST /api/move`, the Move dialog's Vault) moves into another vault as that copy followed by the
original to its vault's trash. Into another vault:

- the copy is one batch in the target vault, written as the caller there, every file's bytes stored anew under that
  vault's key;
- the files the copied notes link to or embed come along as copies, to their own path in the target vault; the same
  bytes already there are used, other bytes there keep their place and the copy takes a "Copy of" name;
- every link of a copied note to something copied is rewritten where it would no longer lead to the copy, as `mv`
  rewrites; links to notes left behind stay as written and lead nowhere, and the answer counts them;
- the history stays in the source vault, with the original in its trash; the copy starts its own;
- skills cross vaults only on the Skills screen, never with `cp` or `mv`.

Within a vault a copy changes no link, as WebDAV's `COPY` and the web app's Duplicate.

## Why

- **History stays.** A history holds other people's writes; the members of the other vault are other people, so
  carrying it would hand them what they never had access to. In the trash the original keeps it and comes back whole.
- **Files come along** (Chris): without them every screenshot of a copied note breaks, since links can't reach the old
  vault. Copies, not moves, because other notes of the old vault may embed the same file.
- **A batch in the target vault**: the copy is all or nothing. A move is two batches in two vaults; if the original
  can't go (changed meanwhile, or published and the caller may not withdraw it), the copy goes to the target's trash
  again, so nothing is half moved.
- **The server rewrites, not the client**: the resolver and `mv`'s rewrite rules are the one truth of where links lead.
- **Skills** are executable instructions; crossing a vault boundary with one stays the person's deliberate step
  (skills design §5).
- **Within a vault no rewrite**: copying is not moving; a bare `[[name]]` in a copied folder already prefers the
  copy beside it, and the old notes don't change because something was copied.

## Consequences

- The tree has a clipboard of its own (Copy keeps the item in the tab, Paste in a folder's or vault's menu copies it,
  a taken name becoming "Copy of …"); the Move dialog offers every vault the user may write.
- `sh` gains `cp`; the hint that sent agents to `cat` and `write` is gone. WebDAV still leaves moves and copies
  between vaults to the client (`502`).
- Links from the old vault to what moved lead nowhere: the dialog and `help mv` say so before.
- A copy counts against the target owner's storage, and a full storage refuses it (`507`).
