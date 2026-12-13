# 0200. A Wikipedia article's free images are stored with it, as the source's attachments

- **Date:** 2026-12-13
- **Status:** Proposed
- **Decided by:** Chris
- **Spec:** [Images of external notes](../superpowers/specs/2026-12-13-external-note-images-design.md)
- **Revises:** the mount vaults design's "images stay out, linked" and its §10.3 (`img <url>` for agents), and the
  non-goal "images stored" of [external notes](../superpowers/specs/2026-12-13-external-notes-design.md)

## Context

The Wikipedia pilot turned each picture of an article into a link to its file page. People see no pictures (the app's
image policy allows its own origin only, against tracking and exfiltration), and agents can't look at them without
`curl`, which is off by default and was taken out of article work on purpose. The pilot kept images out because each
has its own licence and because they would fill the storage.

## Decision

When an article is added or updated, the server fetches its **images from Wikimedia Commons** as **960 px thumbnails**
and stores them as **attachments of the source, bound to the article**: read-only, moving, copying, trashing and
restoring with it, hidden from the tree. The article embeds them where Wikipedia shows them, each with its caption,
author and licence linked to its file page. At most 30 per article and 2 MB per picture; the rest, and every file local
to a Wikipedia (non-free), stay links. The fetch uses only `commons.wikimedia.org` and `upload.wikimedia.org` beside the
Wikipedia client's hosts, with URLs from Wikipedia's and Commons' own answers.

## Why

- People and agents both see the pictures, offline too, through what Kumbu² has: embeds, the lightbox and `img`.
- Commons holds only free files, so a copy with its attribution is what the licences allow; non-free files stay links.
- Storage is bounded per article, and Wikipedia is sparing with pictures (Chris: *"übertreiben tut die Wikipedia ja eh
  nicht mit Bildern"*).
- Rejected: `img <url>` for agents (people still see nothing, each look is a fetch from the shell); a proxy (each view a
  fetch, nothing offline); any image URL (`curl -o` covers it where the admin allows, and a URL can carry data out).

## Consequences

- The Wikipedia client gains two fixed hosts and an image check on the way in.
- The source's bound attachment (`StoredAttachment.SourceOf`) is shared with Zotero's PDF; whichever is built first
  builds it.
- Articles grow by a few MB each against the owner's storage limit; updates fetch only changed pictures.
