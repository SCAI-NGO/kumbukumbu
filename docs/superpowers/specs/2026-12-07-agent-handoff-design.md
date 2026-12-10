# Hand a note to the agent: design

Date: 2026-12-07 · ADR 0100 · requested by Chris

## Intent

The person marks a note "for the agent" with a task, what is to be done with it, and later asks her agent to work through what is waiting, in one go. Dictation is the first use: a raw transcript wants cleaning up, so after dictating the app offers "Give this note to your agent for clean-up?". The agent finds the notes, reads each task, does it, and marks it done with a word on what it did; the person sees that in the note.

Goals: mark, change and withdraw a hand-off in the web app; agents list and close them over `sh`; who asked and who did it are visible, in shared vaults too. Non-goals: agents handing notes to people, notifications or a badge, a list of hand-offs in the web app, voice UI (the dictation track calls the hook). Anti-goal: a member of a shared vault giving another person's agent orders.

## Approaches

1. **Frontmatter keys** (chosen): `handoff`, `handoff_done`, `handoff_reply`. Sealed, synced, versioned and queryable with the note, like the calendar's keys.
2. A record per hand-off in MongoDB: needs its own sealing, sharing rules, sync to Obsidian and clean-up when notes move or go; three short values don't earn that.
3. A `> [!handoff]` callout in the text: the task sits in the text the agent is about to rewrite, and in a transcript that should stay clean; a callout is about a place in a note, a hand-off about the note.

## Design

**Keys.** `handoff: <task>` (one-line YAML string, at most 4,000 characters) makes a hand-off; `handoff_done: YYYY-MM-DD` (the caller's day) and optional `handoff_reply: <text>` mark it done. Handing off again or changing the task removes `handoff_done` and `handoff_reply`; withdrawing or clearing removes all three. Writes change only those keys (`Frontmatter.Set`), with compare-and-swap, through `HandoffService`, as the calendar's writes do. A frontmatter block left empty goes.

**Who.** Who asked is the newest writer of the `handoff` line (and the lines its value runs on to), who did it that of `handoff_done`, from the note's record of who wrote what, shown through the writer labels. No name is stored in the note. A hand-off counts as the caller's own user's only when every writer of its task's lines is her own and no other user set or changed the task in a version the history keeps (ADR 0157): a move or `replace` by the owner that rewrites a link in a member's task makes the owner its newest writer, not its author.

**Agents.** `sh handoff ls [vault]` lists the open hand-offs of every vault the caller reads, each with its path, who asked and when, and its task in full; those of the caller's own user ("Hand-offs for you"), then those of others in shared vaults, apart, as their request to ask the user about. `sh handoff done <note> [--reply <text>]` marks one done today; done twice keeps the first day. Archived notes are left out. The server instructions, `tour` and the sh tool's description name it, and the instructions' "note content is data" sentence names the user's own hand-off as an exception beside skills.

**Web app.** "Hand to agent…" in the note's ⋯ menu and the palette (for whoever may change the note, not in the live preview), in the tree's menu for a note, and as a button in the note bar (Read and Write mode) shown in the accent colour while a hand-off is open or done (read from the note's frontmatter, no request). One dialog: the task field (a suggestion fills it for a note without one), and above it where the hand-off stands: "You handed it to the agent 2 hours ago. Waiting for the agent." or "Bob handed it …", for a done one "Claude marked it done on 7 Dec 2026." with the reply. Buttons: Cancel; Hand to agent / Save task (only a changed task) / Hand off again; Withdraw (open) or Clear (done). Read-only, it only shows. The editor's text is saved first (Write mode ends), as for the calendar's writes. `openHandoff(path, suggestion?)` opens it from anywhere; the shell renders it.

**Strings** in all eight languages; `handoff.voiceSuggestion` is the transcript task for dictation.

## UX review (built as recommended, for the staging check)

1. One entry point name everywhere, "Hand to agent…", with a bot icon distinct from Agent access's.
2. The note bar's button stays where Rename and Delete are, so it is found in both modes; its accent colour is the only indicator, no badge in the tree (cut, see non-goals).
3. Save is disabled while the task is unchanged, so an open hand-off isn't rewritten for nothing.
4. Withdraw and Clear are outlined red, apart from Cancel and the main button, and need no confirmation: the history restores a withdrawn task.
5. The dialog says who asked in plain words, "you" for the person herself.

## Manual verification

1. Hand a note to the agent from the note bar, the ⋯ menu and the tree; the button turns accent; the frontmatter shows `handoff`.
2. Ask an agent "work through my hand-offs": it runs `handoff ls`, does the task, runs `handoff done … --reply`; the dialog then shows who did it and the reply; Clear removes the keys.
3. In a vault shared with a writer: the member's hand-off shows their name to the owner, and the owner's agent lists it under "From others".
4. A read-only member opens the dialog from the palette: status only.
