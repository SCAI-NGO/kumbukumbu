# 0106. ```python output shows only the output where a note is read

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (the maintainer) approved the run's defaults; the details by Claude, in the spec
- **Spec:** `docs/superpowers/specs/2026-12-07-kept-output-and-runs-design.md` §5

## Context

Reports for colleagues who don't read code want the result, not the block. Read mode folds a block's code, but per reader and per device (Python read mode spec §2); print shows it once opened, and a published page or an embedded note shows the code in full.

## Decision

The word `output` after the language in a python fence's info string (` ```python output `) is the author's choice that readers want the output. Read mode says "output only" on the block's fold line and leaves the code out of print; where the block doesn't run (a published page, an embedded note, a presentation) the code is a folded disclosure, one click away, and left out of print. The kept output shows as before.

## Why

The info string is the author's, in the Markdown, per block, and read by every Kumbu² view; other tools ignore its second word and show the code, which is the honest fallback. A frontmatter key would be per note, not per block; the per-device fold is the reader's, which is what this is not.

## Consequences

`remarkPythonOrder` marks such blocks (`dataOutputOnly`), and both the running block and the fallback read it. A block without the word is unchanged everywhere. Nothing runs differently: Run all, Keep output and the bridge treat it as any python block.
