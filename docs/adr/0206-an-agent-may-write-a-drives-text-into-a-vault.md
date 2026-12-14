# 0206. An agent may write a drive's text into a vault

- **Date:** 2026-12-14
- **Status:** Proposed
- **Decided by:** Chris
- **Supersedes:** [0203](0203-a-drive-is-its-persons-alone-and-never-leaves-her-kumbu.md) in part (its "or have its
  files copied or moved into a vault")
- **Spec:** [WebDAV drives](../superpowers/specs/2026-12-13-webdav-drives-design.md)

## Context

ADR 0203 refused copying or moving a drive's files into a vault. After the build the question came up whether an agent
may still read a drive file and write its text, or part of it, into a vault (`cat`, then `write`), and how that fits the
shared vaults.

## Decision

Yes, into the person's own vault; into a shared vault the rules for agents there apply as to any write (a proposal,
unless the vault trusts its people's agents). `cp` and `mv` out of a drive stay refused, and their sentence names the
way that works: read the file and write what is worth keeping.

## Why

- Writing a note is a deliberate act, one file at a time, by the person or her agent on her behalf: a note she keeps,
  not a second copy of the drive kept current behind her back, which is what "no copies" (ADR 0201) rules out.
- In a shared vault the text reaches other people; the shared-vault rules exist for exactly that, so they apply
  unchanged instead of a rule of the drive's own.
- `cp` would carry a folder, and the files a note links to, in one command: the mass copy a drive avoids. Refusing it
  costs an agent one more step for a single file.

## Consequences

- Nothing in the write path asks where a text came from; the refusal of `cp`/`mv` and its sentence are the only change.
- Sharing, Obsidian sync, WebDAV serving, publishing and the export still leave a drive out (ADR 0203).
