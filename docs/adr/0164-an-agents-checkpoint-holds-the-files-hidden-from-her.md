# 0164. An agent's checkpoint holds the files hidden from her

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Claude, for Chris's review (hand tests of 1.0.0-pre.10)
- **Spec:** [Not for AI on files](../superpowers/specs/2026-12-08-not-for-ai-files-design.md)
- **Supersedes in part:** [0148](0148-not-for-ai-on-files-hides-them-from-agents-in-the-store.md), where it has checkpoints leave a hidden file out when an agent makes one

## Context

ADR 0148 has the store treat a file marked Not for AI as absent for an agent, checkpoints included. A checkpoint an
agent made therefore held only what she could see. The person's restore of it then listed every hidden file in its
scope as made since and would have trashed them: a restore to the agent's checkpoint lost the very files the person
had kept from agents.

## Decision

A checkpoint records the real state of its scope, whoever makes it. When an agent makes a folder or vault checkpoint,
the store adds the notes and attachments in its scope that are hidden from her, with their marks sealed as ADR 0153
has it. What she reads of a checkpoint stays as before: hidden files are left out of every listing, read, `diff` and
restore of hers. Her `mkcp` answer counts only what she sees. A file a checkpoint withholds from her is answered as no
such file there, never as made since.

## Why

One rule for checkpoints, as people expect from a "save point": what a restore brings back shouldn't depend on who
pressed the button. The read side already filters by the sealed marks, so holding the hidden files exposes nothing. A
refusal of `mkcp` for an agent wherever a hidden file lies in scope was weighed and lost: it would tell her that
something hidden is there, and leave agents without checkpoints in exactly the vaults people protect. Recording in the
checkpoint that files were left out, for the restore to spare them, lost too: it is more state, and a person's restore
of such a checkpoint still couldn't bring the hidden files back.

## Consequences

- A person's restore of an agent's checkpoint treats hidden files as any other: changed ones go back, removed ones come
  back, none goes to the trash for being hidden.
- Checkpoints agents made before this still lack their hidden files; restoring one as a person still offers to trash
  them, and the preview says so. Removing such checkpoints, or making new ones, closes it.
- A note checkpoint of a hidden note stays impossible for an agent: she gets "No such file or directory" as for any read.
