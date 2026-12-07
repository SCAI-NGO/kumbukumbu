# 0125. A comment is a callout, and a mention resolves per viewer

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris approved the Run 1 defaults ("@alias resolves against vault members' aliases, mentions only in the callouts inbox"); Claude read them against the collab design's naming rules
- **Spec:** [2026-12-07-teamwork-design.md](../superpowers/specs/2026-12-07-teamwork-design.md) §1

## Context

People working on a shared vault want to leave a remark on a passage and ask someone in particular to look at it. Kumbu² has no comment store, and members of a shared vault are "another user" to each other by design (collab design §8.2): only the owner sees her members, by the labels she gave them, and members see the owner by display name. A mention has to name someone without breaking that.

## Decision

A comment is a `> [!comment]` callout under the block it speaks of, its title the commented text in quotes, no author in the text; **Resolve** folds it (`[!comment]-`). A mention is `@handle` in it. Whom a mention names is decided on the server for each viewer, from the names she already has in that vault: the owner by her username or display name, a member by her username or the owner's label for her (spaces left out, case and Unicode forms folded). The callouts inbox marks a comment that mentions the viewer as **Needs you**; nothing else notifies. The people a writer is offered as chips are those §8.2 already shows her: the owner her members, a member the owner.

## Why

- **A callout, not a store.** It is sealed, synced to Obsidian and rclone, kept in the history and readable by agents with the tools they have, as hand-offs in frontmatter are (ADR 0100).
- **Author from blame.** A typed name could be anyone's and would show members names the labels hide.
- **Per viewer on the server.** Resolving `@bob` to a person for everyone would need a member directory, which §8.2 rules out. Matching only the viewer's own names reveals nothing to anyone: the viewer learns she was named, the writer learns nothing back, not even whether the name matched (or a member could probe who is in the vault).
- **Inbox only.** Mail or push would need addresses and a delivery channel Kumbu² doesn't have; the inbox is where questions already wait.

## Consequences

- A member can't be offered other members to mention; she can still type a name she knows, which reaches that person if it is one of her names in the vault.
- Renaming one's label or username changes which old mentions reach her; old text is not rewritten.
- `mentionsYou` is computed while listing callouts, from the quote's lines, for comments only; no index.
