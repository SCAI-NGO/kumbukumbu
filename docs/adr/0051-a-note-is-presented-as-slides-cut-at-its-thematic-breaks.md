# 0051. A note is presented as slides cut at its thematic breaks

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decided by:** Chris (maintainer)
- **Spec:** the pull request that brings "Start presentation…" (a preview in 0.8.0)

## Context

A note should be shown as a presentation without a second format: the person writes Markdown as always and marks where one slide ends. The mark has to be one that every Markdown reader already understands, that Obsidian shows sensibly, and that can't be mistaken for something else in the same text: a note's frontmatter fences, a setext heading's underline and a `---` in a code block all look like one.

## Decision

A slide ends at a thematic break (`---`, `***` or `___`) as the Markdown parser finds it at the top level of the note's body: never in the frontmatter, a code block, maths, a comment, a list or a quote, and never a setext heading's underline. Parts with nothing in them are no slides. Each slide is rendered as Read mode renders the note. The presentation is started from the note's menu ("Start presentation…", so the palette has it too) or with F5, Shift+F5 at the slide in view, in Read mode only.

## Why

The thematic break is what Marp, reveal.js's Markdown and Obsidian's own Slides plugin cut at, so a note written for one of them presents here unchanged, and outside a presentation it is still a rule that reads as a section break. Deciding it on the parsed tree rather than by a pattern over lines is what keeps the look-alikes out; a pattern would need to re-implement CommonMark's block rules to get them right. Presenting is something done with the note, so its home is the note's menu (ADR 0048); F5 is the shortcut presentation programs share, and Ctrl+Shift+P, which was asked for first, is Firefox's private window and can't be taken by a page.

## Consequences

- A note that uses rules as decoration presents with a slide per section; that is the price of needing no extra syntax.
- Wiki links and tags show as text in a slide: a tap would open a note under the full-screen presentation.
- Transitions, speaker notes and a presenter view are not part of this; when they come, they build on the same cut.
