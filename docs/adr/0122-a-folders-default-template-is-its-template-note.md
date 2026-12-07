# 0122. A folder's default template is its `_template.md`

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (default approved for Run 1), with Claude
- **Spec:** [Daily notes, templates and capture](../superpowers/specs/2026-12-07-daily-notes-templates-capture-design.md)

## Context

People want every new note in a folder (meetings, people, recipes) to start from the same template, and to choose a template when they make a note. Kumbu² only inserted a template into a note already there.

## Decision

A note named `_template.md` (any case) in a folder is that folder's default template: every new note made in that folder starts from it, filled in as Insert template fills it, with `{{title}}` empty and an empty level-1 heading where the template has none, so the heading typed first names the note. It counts only for its own folder and is never listed among the templates to choose. **New note from template…** makes a note from any template of the vault's Templates/.

## Why

- A note in the folder travels with the vault: Obsidian, members, agents and an export see the same rule, and there is no settings screen to keep.
- One rule: the gap report's second form, a Templates/ note named like the folder, would catch folders named like a template by accident.
- Inheriting from parent folders was left out: where a note comes from would be hard to see.

## Consequences

- Making a note in such a folder reads the template first: one request more, and it needs a connection (offline, a note starts as a heading alone).
- A note named `_template.md` that was meant as an ordinary note now fills new notes; the name is unusual enough to accept that.
