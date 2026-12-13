# 0176. A source's note is written by its source and placed by its person

- **Date:** 2026-12-12
- **Status:** Proposed
- **Decided by:** Chris
- **Spec:** [mount vaults](../superpowers/specs/2026-12-12-mount-vaults-design.md) §3.3, §3.4

## Context

In a mount vault the text comes from the source (a Wikipedia article), but Chris wants to file articles in folders of
his own ("People", "Concepts", "Places") and name them as he likes ("Der Dichter Schiller"). Read-only marks (ADR 0147)
refuse moves too, so they don't fit.

## Decision

In a mount vault the store refuses creating an article and every change to an article's content unless the source
writes it (under a writer reference of its own, `source`/`wikipedia`), on every route. Her own notes and attachments
live beside the articles and are hers as in any vault, so a note about an article links to it within one vault. Folders, moves, renames, removing to the trash, restoring
from it and archiving are the person's and her agents'. What the source keeps about a note (its item, languages,
revisions) lies sealed in the payload, not in the frontmatter. Read-only marks still bind the source.

## Why

- The text's read-only is real only if the store enforces it; a check in the web app would be cosmetic.
- The order is the person's: the content comes from the source, its place from her.
- Her notes in the same vault (Chris, 2026-12-12): links resolve within one vault only, so this is what gives her notes
  real links, backlinks and graph edges to the articles they react to. Links across vaults lost for now: a project of
  its own.
- The payload, not the frontmatter, as ADR 0147 reasoned: a write can't take it away.

## Consequences

- History and blame show the source as the writer of an article's text.
- A move that rewrites links in articles counts as the source's change, since only link targets change.
- A restore that would bring back an article's older text (a version restore, a changeset revert, a checkpoint
  restore, a move or a restore from the trash carrying another version) is refused like any other change of its text.
- A checkpoint keeps an article's text, not its source's record: restoring a checkpoint that holds an article deleted
  since brings it back as her own plain note. A create by anyone but the source would otherwise break the rule above;
  she gains nothing she couldn't have by pasting the text herself; and the provenance is then rightly hers. Restoring
  from the trash, the usual way back, keeps the source's record.
- WebDAV's writes back to the remote will need their own rule on top of this one.
