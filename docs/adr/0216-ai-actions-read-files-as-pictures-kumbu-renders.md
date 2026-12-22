# 0216. AI actions read files as pictures Kumbu² renders

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Claude, within the maintainer's brief for image and PDF actions
- **Spec:** [Understanding documents](../superpowers/specs/2026-12-22-understanding-documents-design.md) §1

## Context

AI actions on images and PDFs need the file's content at a model. The curated models come through six providers; checked on
2026-12-22, only Claude takes a PDF as such, while every curated model but Ergo 1.0 takes pictures.

## Decision

No file is ever sent. Our own sidecar renders an image or a PDF page to a picture of bounded size, and that goes out, a
page together with its extracted text. The model registry says which models see (`vision`), and for these actions a level is
resolved among those alone; a pinned model that doesn't see gives way to Auto.

## Why

One way for every provider, so the choice of model stays the person's and the vault owner's. Rendering strips metadata and
active content, bounds the size, and was already there for agents. Sending the PDF to those who take it would mean two
code paths with different results, and would favour one maker.

## Consequences

A page costs the tokens of a picture and of its text. A model added to the registry must have its `vision` flag checked. What
the sidecar can't read, no AI action can.
