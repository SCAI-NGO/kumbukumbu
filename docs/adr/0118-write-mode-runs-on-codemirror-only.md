# 0118. Write mode runs on CodeMirror only

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer (CodeMirror kept after its trial on staging, the textarea removed for 1.0.0); Claude on the shape
- **Spec:** [Write mode for 1.0.0](../superpowers/specs/2026-12-07-write-mode-design.md)

## Context

[ADR 0085](0085-write-mode-may-run-on-codemirror.md) put Write mode on CodeMirror 6 behind a trial setting,
the plain textarea the default, and said the textarea would go once CodeMirror was kept. The maintainer kept it. The
features planned for Write mode next (spell check per paragraph, moving lines, typewriter scrolling) are a decoration,
a command and a scroll margin on CodeMirror, and a second, hand-made implementation on a textarea each.

## Decision

CodeMirror is Write mode's only editor. The textarea, the setting "Use the new editor (trial)", the hidden copy that
measured the caret, the find bar's marks behind transparent text and the `execCommand` path into the browser's undo go.
The code around the editor keeps working on the surface the trial gave it (`SourceArea`, now an interface CodeMirror
alone implements): the text and selection named as a textarea names them, an edit as one step of CodeMirror's undo,
the caret's place on screen, the find marks.

## Why

- One editor to keep right instead of two; every Write mode feature from now on is written once.
- Keeping the surface rather than porting every caller to CodeMirror's own API: about fifteen modules and their tests
  already work on it, the port would change nothing a person sees, and it can still be done one module at a time
  where a feature needs more of CodeMirror.
- No switch back: a setting that chooses an editor nobody maintains is a trap, not a safety net.

## Consequences

- Every device writes with CodeMirror. What a textarea did by itself, IME composition, autocorrect, the selection
  handles and the on-screen keyboard on a phone, rests on CodeMirror and is a hand test on real devices.
- Tests reach the editor through `web/src/test/source.tsx` and, end to end, `web/e2e/support/source.ts`.
- CodeMirror's Markdown parser, about 50 kB, is part of the lazily loaded Write mode for everyone.
