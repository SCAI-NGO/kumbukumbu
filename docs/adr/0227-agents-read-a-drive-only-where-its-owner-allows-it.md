# 0227. Agents read a drive only where its owner allows it, and never change one

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decided by:** Chris
- **Supersedes:** [0212](0212-every-agent-write-to-a-drive-is-a-proposal-of-one-file.md);
  [0203](0203-a-drive-is-its-persons-alone-and-never-leaves-her-kumbu.md) in part (that a right on the vault is enough for
  her agents to read it)
- **Spec:** [Agents read a drive only where its owner allows it](../superpowers/specs/2026-12-27-agents-read-drives-design.md)

## Context

A drive shows folders on another server, often with other people's files. An agent with a right on it could read them all,
and propose uploads, changes and removals of single files.

## Decision

Each drive has a switch, "My agents may read this drive", off at first. While it is off, an API key or an app connection
doesn't open the drive, whatever its rights say. Agents never change a drive: their proposals for drives are gone, and
every write is refused. Switching on takes the password window, as every widening of a credential's rights does. The
person herself reads and changes her drives as before.

## Why

- What an agent reads goes to its AI provider, and a drive's folders weren't put into Kumbu² for that: it takes a decision
  at the drive, not only a right in a key's table.
- Files that others can change may hold instructions meant for an agent, so the safe state is the default.
- Proposals for drives brought little (one Markdown or Python file at a time, approved by hand), and an approved upload
  could still carry private text to readers Kumbu² can't name.
- Excluding agents altogether lost: asking an agent about the files of one's own Nextcloud is much of what a drive is for.

## Consequences

- One place enforces it, where an agent's credential opens its vaults; no command or route asks again.
- Whoever wants an agent to edit such files uses a vault, or an agent on their own computer.
- The 1.1.0 pre-releases let agents read drives with a right alone; after the update the switch has to be turned on once.
