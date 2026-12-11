# Agent task keys: design

Date: 2026-12-11 · ADR 0168 · requested by Chris

## Intent

A person works a task out with one agent, say two hours on claude.ai of talk, experiments and artefacts, and then wants another agent, say Claude Code, to build it. Today they copy a summary across or name a note's path. A task key is a handle short enough to say: "make this a task for Claude Code" answers "here: FARA-SAKA", and later "implement FARA-SAKA" is enough for the other agent to find the note.

Acceptance: that exchange works end to end, the first agent telling the key unasked, the second finding the note from the key as the person types it.

Non-goals: a list of tasks in the web app, assigning tasks to particular agents, a key for something other than a note. Anti-goal: a member of a shared vault giving another person's agent orders by key.

## Design

**Key.** Eight letters of A to Z without I, L, O and U (22 letters): Crockford's Base32 letters, without its digits. Stored without a separator (`FARASAKA`), shown as `FARA-SAKA`. Read case-insensitively, with or without the hyphen, or with a space in its place. Drawn at random (`RandomNumberGenerator`).
- *Why letters only* (Chris, 2026-12-11): on a phone the key is typed on three keyboard rows instead of four, and it reads better aloud. 22⁸ ≈ 5.5 × 10¹⁰ keys are plenty for keys that live days or weeks.
- *Why no I, L, O, U:* I, L and O are misread as 1 and 0; without U no rude English word spells itself, as in Crockford's alphabet.

**Where it lives.** The note's frontmatter: `agent_task: FARASAKA`, and `agent_task_done: YYYY-MM-DD` once done. Not `task`: that is the calendar's key (`task: open` makes a to-do), and a calendar task and an agent task are different things one note may both be.
- *Why frontmatter* (as for hand-offs, ADR 0100): sealed, synced to Obsidian, versioned and moved with the note; no record of its own to seal, share and clean up.

**Scope and uniqueness.** A new key is unique among every note the caller can read, in every vault, open or done, archived notes included. `get` searches the same notes. Read on demand, as hand-offs are; no index.

**Done and reuse.** `done` writes `agent_task_done` and leaves the key in the note. The key stays taken for as long as a note holds it, which is the cooldown before reuse; once the note is gone a key comes back only by drawing it again at random, a 1 in 5.5 × 10¹⁰ chance per draw.
- *Why no stored cooldown:* a store of retired keys needs its own sealing and per-user scope for a guarantee that random draws already give. Keeping the key in the done note also lets `get` answer "what was FARA-SAKA?" afterwards.

**Commands** (`sh agent-task`, writes as the caller with compare-and-swap, changing only its own keys, as the hand-off's):
- `create <note>` gives the note a new key and prints the key alone on the first line, then a line telling the agent to tell its user the key now. A note with an open key keeps it (printed again); one with a done key is opened again (its `agent_task_done` goes). An `agent_task` that holds no key is left alone, with an error.
- `get <key>` prints `KEY  open|done DAY  path`, who set the key and when, a warning when that is not the caller's own user, what to do once done, a blank line and the note (or, past about 22,000 characters, where to read it). Two notes with the key (a copied note) are both named, and the agent asks which.
- `done <key>` marks it done today in the caller's zone.
- In the web app's console, `get` runs and `create` and `done` are refused, as for `handoff done`.

**Who set it.** The newest writer of the `agent_task` line; the caller's own only when every writer of that line is, and no other user set or changed the key in a version the history keeps, as for hand-offs (ADR 0157). An agent asks its user before acting on a task someone else set.

**Skill.** The system skill `agent-tasks`: write the task note for an agent that knows nothing of the conversation, `create`, and always tell the user the key; on a key, `get`, act on it (asking first where `get` says so), `done`. The server instructions, the sh tool description and `tour` name the command, so an agent handed "implement FARA-SAKA" knows where to look without the skill.
