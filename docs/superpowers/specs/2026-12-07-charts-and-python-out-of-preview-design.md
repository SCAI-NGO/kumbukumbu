# Charts and Python out of preview

Date: 2026-12-07. Status: decided by the maintainer for 1.0.0. Follows the curl spec of the same day (`2026-12-07-curl-out-of-preview-design.md`); builds on the chart preview design (`2026-11-29-chart-preview-design.md`, ADR 0056) and the Python preview design (`2026-11-30-python-preview-design.md`, ADRs 0059 and 0079).

## Why

Charts (0.8.0) and Python blocks (0.8.0) shipped as previews: a line in the table editor's Chart view and one in every Python block's bar, each with "Preview." and a "Tell us what you need" link, and "a preview" in the README, the `write-data-science-query` skill, the error messages of the `kumbu` module and the security architecture. Since then both have had their 1.0.0 polish (a second value axis and turned pies, ADRs 0080 and 0081; Read mode, kept output and Run all for Python). *Decided by the maintainer on 2026-12-07:* they go out of preview with 1.0.0.

## What changes

- **The two lines go**, with their feedback links and their keys in every locale (`blocks.chart.preview`, `python.bar.preview`). The Python bar keeps its layout with a spacer in the line's place.
- **The wording**: "preview" goes from the README, the skill (its "the API may change" with it), the `kumbu` module's docstrings, the bridge's TooLarge messages, the refusal of a query that searches by meaning, and the security architecture. The README's "the `kumbu` module and the output format may change until 1.0.0" goes: from 1.0.0 they are kept stable as any other interface.
- **What stays**: `KUMBU_PYTHON` (default on) is the operator's switch, not the preview's, so it stays. The specs and ADRs keep their names; code comments that cite "preview spec §…" cite those documents. The CM6 editor in Settings › Editor stays a trial (ADR 0085). The 0.8.0 curl preview stays named where it is history.
- **Left over from curl**: the "preview" in `compose.yaml`, `.env.example` and the security architecture's fetcher paragraph goes too.
- **Left over in the README**: slides were still "a preview" there, with no label in the app; the word goes.

## Tests

Changed first: a Python block shows no preview line and no feedback link (`PythonBlock.test.tsx`; the editor's Shift+Tab now lands on Run, `PythonEditor.test.tsx`); a query's chart shows no preview line (`BaseBlock.chart.test.tsx`).
