# 0083. The interface zooms by its root's size, its sizes in rem

- **Date:** 2026-12-06
- **Status:** Proposed
- **Decided by:** Claude, overnight, on the maintainer's request for a UI zoom; for his review
- **Spec:** [i18n and text size](../superpowers/specs/2026-12-06-i18n-and-text-size-design.md) §4

## Context

Settings › Appearance gets a zoom for the interface. The app had its root fixed at 16 px and 547 sizes of text and
spacing in pixels.

## Decision

The root's size is the browser's text size times the chosen zoom, and the app's sizes of text and spacing are in rem,
so they follow it. Borders, radii and underline offsets stay in pixels. Fields keep at least 16 px. Read mode's text
and Write mode's text have their own variables (`--reader-size`, `--write-size`), in rem, so the zoom scales them too.

## Why

CSS `zoom` on the root would have needed no conversion, but in Chromium it scales viewport units and the coordinates
fixed menus are placed by: the shell (`100dvh`) would overflow the screen and popovers would land beside their
anchors. Scaling the root is what the browser's own text size does and breaks neither. Starting from the browser's
size instead of 16 px also respects a person's browser setting.

## Consequences

- New sizes of text and spacing are written in rem (or Tailwind's scale); a pixel size doesn't zoom.
- Fields of less than 16 px make iOS zoom: they use `max(…, 16px)`.
