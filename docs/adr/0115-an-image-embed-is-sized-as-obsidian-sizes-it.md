# 0115. An image embed is sized as Obsidian sizes it

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (gap report item W5, Run 1 defaults), with Claude
- **Spec:** [Read mode polish](../superpowers/specs/2026-12-07-read-mode-polish-design.md)

## Context

Vaults that come from Obsidian size their pictures in the embed: `![[shot.png|300]]`, `![[shot.png|300x200]]`, `![alt|300](shot.png)`. Kumbu² read the number as the link's text (the chip said "300") and the published copy dropped it.

## Decision

The part after an image embed's last `|`, when it is a width or `widthxheight` in whole pixels, is the image's size: one number is its width (the height follows), two are a box it fits in, keeping its proportions. It is a maximum: the image never grows wider than the text. A sized image is shown unfolded by default. The published copy keeps the size in the image's alt, escaped as `name\|300`, and the published reader sizes the image by it with `width` and `height` attributes.

## Why

- The syntax is Obsidian's and already in people's vaults; anything else would make them rewrite their notes.
- A size is the author asking for the picture to be seen at that size, so folding it by default (as unsized images are, for phones) would undo the author's choice.
- The alt is the one place in a copy's Markdown that carries it without a new format; the escaped bar keeps a table row whole. Attributes, not a style, because the reader page's CSP allows no inline style.

## Consequences

- An alias that is only digits (`![[shot.png|2024]]`) is read as a size, as Obsidian reads it.
- The reader and the app parse the size each on their own: the reader imports nothing of the app.
