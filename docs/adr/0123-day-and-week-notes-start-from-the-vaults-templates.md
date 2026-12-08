# 0123. Day and week notes start from the vault's Daily and Weekly templates

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (default approved for Run 1), with Claude
- **Spec:** [Daily notes, templates and capture](../superpowers/specs/2026-12-07-daily-notes-templates-capture-design.md)

## Context

Today and This week found or made the day and week notes with their date as a heading only. Diary writers want their daily structure in every new day note, and the gap report asked for the template and folder as a per-vault setting.

## Decision

A new day note starts from `Templates/Daily.md`, a new week note from `Templates/Weekly.md`, where the vault has them; both are still made in `Calendar/`. The web app fills the template (`{{title}}` the note's name) and sends the text with the Today or This week request; the server writes it only when it makes the note. No setting: the convention is the setting.

## Why

- Obsidian's Periodic Notes uses the same names by convention, so vaults that come from Obsidian often have them already.
- The server has no template filler, and one with the interface's names of days and months exists in the web app; a second in C# would drift from it.
- The folder stays `Calendar/`: the calendar finds day notes anywhere by name, so a journal kept elsewhere keeps working, and a setting for the folder would only change where new ones go.

## Consequences

- `sh calendar today` (agents) still writes the heading alone; an agent that wants the template reads it itself.
- The request carries the note's first text, at most 1 MiB, and is checked as any write.
