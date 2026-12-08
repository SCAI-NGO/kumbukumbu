# 0141. Colab's form parameters are controls in a python block's bar

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** the maintainer (Run 2 defaults, 2026-12-08), on Claude's proposal
- **Spec:** [chart zoom and parameters](../superpowers/specs/2026-12-08-chart-zoom-and-parameters-design.md)

## Context

A python block's inputs are numbers in its code: trying another threshold means Write mode, an edit, Read mode, Run (gap report D9). Colab, Jupyter widgets and Observable all offer controls instead; Colab's `# @param` comments are plain Python that runs anywhere.

## Decision

A top-level assignment with Colab's `# @param` comment is a control in the block's bar, in Read mode: a list is a dropdown, `{type:"slider", min, max, step}` a slider, `{type:"boolean"}` a switch, `{type:"string"}`, `{type:"number"}` and `{type:"integer"}` fields. A changed value is written into the code's line as one version of the note, then the block runs; later blocks that read it are marked out of date and not run. A reader who may not write runs the value in their browser only, marked "Not saved". Print shows the values as text.

## Why

- **Colab's syntax verbatim:** notebooks opened as notes (ADR 0114) show their controls, and the code stays plain Python that runs in Jupyter, Colab and `sh`. A shorter `{min, max, step}` of our own would be a second syntax for the same thing.
- **The value in the code:** the note says what ran, an agent reads it, history keeps each value; a value held aside would make the code lie.
- **Later blocks marked, not run:** a long block shouldn't start because a slider moved above it; Run out-of-date blocks is one click.

## Consequences

- Every change of a value is a version of the note; a slider writes only when it is let go, a field a second after the last key.
- The out-of-date mark of a changed parameter lives in the page's session and ends at the block's next run or a reload.
