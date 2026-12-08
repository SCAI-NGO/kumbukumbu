# 0120. A vault's home note is kept as Obsidian's Homepage plugin keeps it

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (one home note per vault, set by its maintainers), with Claude (where it is kept)
- **Spec:** [Links and navigation](../superpowers/specs/2026-12-07-links-and-navigation-design.md)

## Context

A vault's home note (gap report U5) opens the vault: a dashboard with its queries, board and charts. Chris chose one home note for the vault, the same for every member, set by those who may maintain it, rather than a setting per device. It has to live somewhere in the vault, and Obsidian's Homepage plugin (about 1.5 million downloads) already keeps exactly this in `.obsidian/plugins/homepage/data.json`.

## Decision

The home note is the Homepage plugin's `Main Homepage` of the kind `File` in `.obsidian/plugins/homepage/data.json`, its `value` the note's path in the vault. The file is one of the vault's structural files: only those who may maintain the vault change it. The server takes it as a JSON object of at most 64 KB; the web app reads and writes the plugin's format, keeping its other settings.

## Why

- A vault used from both sides has one home note, not two that drift: one set in Obsidian opens in Kumbu², and the other way round.
- The plugin fills every missing setting of a homepage from its defaults, so a file Kumbu² writes from scratch is one the plugin reads.
- A file of Kumbu²'s own (`.kumbu/home`) would be simpler to parse, but would mean a second home note for the same vault in Obsidian; a frontmatter property (`home: true`) could be set by any writer, and two notes could claim it.
- Structural, as the board and the property types are: what every member sees first is the maintainers' choice.

## Consequences

- It is the second hidden file Kumbu² creates, after `.obsidian/types.json`; any other dot name is still refused.
- Kumbu² follows only the plugin's `File` kind; a home page of another kind (a daily note, a workspace) opens nothing here.
- A writer who uses the plugin in Obsidian can't sync a change of it back: the server refuses it as for the board's file.
- Should the plugin change its format, the read is tolerant (no home note, nothing breaks), and the write keeps what it doesn't know.
