# 0084. The lightbox shows common text formats as their text

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** `docs/superpowers/specs/2026-11-18-files-design.md`, decision 5

## Context

Decision 5 of the files spec gave a file of no previewed kind a card with its name, size and Download, and no viewer for text files. A CSV or TSV file has since been shown as a table. A YAML probe, a JSON export, a Python or JavaScript script kept beside the notes still showed "No preview for this file": to read twenty lines, one had to download them.

## Decision

The lightbox shows a file in a common text format, known by its extension (YAML, JSON, TOML, XML, INI and other settings, Python, JavaScript, TypeScript, shell scripts, `.txt`, `.log`), as its text in a read-only `pre`, highlighted where it knows the language, up to 2 MB. A larger file, or one that isn't UTF-8, keeps the card. The tree, the trash, Recent and the archive give these files an icon by what they hold: code, data, settings, a table, plain text.

## Why

Reading such a file is what one opens it for, and it costs nothing to keep safe: React sets the text as text, so markup in an XML file or a script is never rendered or run, and nothing is fetched beyond the file itself. The highlighting is the one a python block already uses in Read mode (Lezer's `classHighlighter`, no editor), with CodeMirror's legacy modes (MIT) for the languages the app had no parser for; it loads only with the first file it highlights. Detecting text by content instead of the extension would have shown any small binary that happens to decode as UTF-8, and offered no language to highlight. An editor was not asked for: the file stays read-only, as a CSV's table does.

## Consequences

A file with another extension still shows the card; adding a format is a line in `web/src/attachments/textPreview.ts`. Past 2 MB a file is a card even when it is text, and past 256 KB it is shown without highlighting. The lightbox is black in every scheme, so its code takes the Kumbu scheme's code colours.
