# 0095. An embedded SVG is drawn inline, rebuilt from an allowlist

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [inline SVG](../superpowers/specs/2026-12-07-inline-svg-design.md)

## Context

Since 0.6.0 an SVG is shown as an image only, through `<img>`, where nothing in it runs or loads; inline SVG was left for when a sanitiser could come with it. As an image a drawing can't follow light and dark, and its text can't be selected or found. An SVG in the page runs on the app's origin, so whatever of the file reaches the page must be harmless: no script, no external load, no CSS reaching out of the drawing, no id colliding with another.

## Decision

An embedded SVG file is drawn inline in Read mode, in print and on the reader page; the lightbox, thumbnails, gallery and history keep `<img>`, and an `<svg>` in a note's text stays text. The browser parses the file as XML, and a new drawing is built in the page's document from an allowlist of elements and attributes: no `script`, `foreignObject`, animation, `class`, event handler or external reference, `href` only to an id of the same drawing (or a base64 raster image), CSS from `style` attributes and simple `<style>` rules turned into presentation attributes, every id prefixed per drawing, the root kept in its box. A file of more than 10,000 elements, or one the browser can't parse, stays an image.

## Why

- **Build from an allowlist, never filter in place or reparse:** what nobody listed can't appear, and without a string in between there is no mutation XSS. DOMPurify would need a dozen overrides and our own hooks for CSS and ids, so the code to trust is ours either way; ours is short and reads as the rules.
- **CSS as attributes:** a `<style>` in the page styles the whole document, and the reader page's policy refuses inline styles; attributes go through the same check as every other value and draw the same in the app and on the reader page.
- **Files only:** one rule (raw HTML is shown as written), no new format, and the file stays what an agent writes, looks at with `img` and corrects.

## Consequences

- Drawings in `currentColor` follow the theme and print dark on white; text in them is selectable.
- What the builder drops doesn't show inline (animation, links, foreign HTML, complex CSS selectors); a drawing that relied on them looks different from the same file as an image.
- The allowlist is ours to keep: a new element or attribute shows only once listed, and each one listed must load and run nothing.
- The stored file is unchanged: the export, Obsidian and WebDAV clients still get it as written (SVG as an image, decision 9).
