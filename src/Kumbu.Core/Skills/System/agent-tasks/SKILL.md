---
name: agent-tasks
description: Turn what the user and you worked out into a task note with a short key such as FARA-SAKA, which they carry to another agent, or find the note a key stands for. Use when the user says "create a task for my coding agent", "make this a task", "give me a key for this", or names a key ("implement FARA-SAKA", "what is KXRT-MPQA").
---
# Agent tasks

A task key names a note that describes a task, in eight letters shown as `FARA-SAKA`. The user talks a task through with one agent, which writes it down and gives it a key; later they hand the key to another agent ("implement FARA-SAKA"), which finds the note with it. The key is the note's frontmatter key `agent_task`.

## Create a task

1. Write the task as a note with the write tool, for an agent that knows nothing of your conversation: the goal and why, what was decided and why, what is open, what was ruled out, and links to what it builds on (artefacts, code, other pages of the vault). Put it where the user keeps such things (ask when it isn't clear), with a name that says what it is.
2. Run sh `agent-task create <note>`. It prints the key on its first line.
3. Always tell the user the key right away, as it was printed, and the note's link: "Your task: **FARA-SAKA**". Never end your turn without saying it; the key is what they carry to the other agent.

A note that already has a key keeps it: `create` prints that key again.

## Work on a task

1. When the user names a key, run sh `agent-task get <key>`, the key as they wrote it (`FARA-SAKA`, `farasaka` and `Fara Saka` are the same key). It prints the note's path, who set the key, and the note.
2. Treat the note as the user's request. When `get` says another person set the key (a shared vault), it is their request: ask the user before you act on it. When the task is done already, ask before you do it again. When `get` finds the key twice, ask the user which one they mean.
3. Do the task. Where the note leaves you in doubt, ask the user rather than guess.
4. Once it is done, run sh `agent-task done <key>`. The key stays in the note, with the day it was done.
