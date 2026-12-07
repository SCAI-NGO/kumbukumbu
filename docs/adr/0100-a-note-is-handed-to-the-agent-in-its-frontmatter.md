# 0100. A note is handed to the agent in its frontmatter

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Claude, proposed to Chris in the thread and built as proposed
- **Spec:** [2026-12-07-agent-handoff-design.md](../superpowers/specs/2026-12-07-agent-handoff-design.md)

## Context

People want to give a note to their agent with something to do with it: clean up a dictated transcript, turn notes into a plan, tidy a table. They mark it in the web app and later tell the agent to work through what is waiting; the agent needs to find those notes, read the task beside each, do it and say that it did. Kumbu² already has questions for agents (`> [!question]` callouts) and the calendar's to-dos, but a question lives in the note's text and a to-do has a date; neither is "this whole note, this task, for the agent".

## Decision

A hand-off is three frontmatter keys of the note: `handoff`, the task; `handoff_done`, the day an agent marked it done; `handoff_reply`, what the agent did. No separate record and no name in the note: who asked is the writer of the `handoff` line and who did it the writer of `handoff_done`, from the note's record of who wrote what (blame), shown through the writer labels. `sh handoff ls [vault]` lists the open hand-offs with their task and who asked, those of the caller's own user first and those of other people in a shared vault apart, marked as their request; `sh handoff done <note> [--reply]` marks one done. The web app writes and withdraws them through `/api/vaults/{vault}/handoff`, offered in the note bar, the note's menu, the palette and the tree's menu, in one dialog that also shows where the hand-off stands. Writes go through `HandoffService`, which changes only those keys, with compare-and-swap, as the calendar does.

## Why

- **Frontmatter, as the calendar.** A hand-off then is part of the note: sealed under the vault's key with it, carried to Obsidian, rclone and the offline copy, kept in its history, readable by Bases and `query`, and gone with the note. A collection beside the notes would need its own sealing, sharing, sync and clean-up for three short values.
- **Who asked from blame, not a stored name.** A name written into a shared note would show every member a person's name the labels may not give them ("another user", "Bob (left)"), and could be typed by anyone. The record of who wrote each line already exists and is shown per viewer.
- **Others' hand-offs apart.** A task is an instruction to the agent, the one kind of note content an agent acts on. In a shared vault any member with write access can add one, so a member could otherwise give the owner's agent orders. Only the caller's own user's hand-offs are "for you"; the rest are listed for the agent to ask about first. The server instructions and the tour say the same.
- **Done stays until cleared.** The person sees in the dialog that it was done, by whom and what the agent did, and clears it, or hands it off again. Removing the keys at once would leave her only the history to find that out.
- **Text, not callouts.** A callout would put the task into the note's text, which the agent is about to rewrite, and into a transcript that should stay clean.

## Consequences

- `handoff`, `handoff_done` and `handoff_reply` are keys the server reads; a note's properties box shows them like any other key, and Obsidian can set them too.
- `handoff ls` reads every note of the vaults it covers, as the calendar does: no index.
- A task and a reply are at most 4,000 characters, written as one-line YAML strings, so their line in the record of who wrote what is the one that changes.
- Other parts of the web app open the dialog with `openHandoff(path, suggestion)` (`web/src/handoff/store.ts`); dictation uses it to offer a transcript to the agent for clean-up.
