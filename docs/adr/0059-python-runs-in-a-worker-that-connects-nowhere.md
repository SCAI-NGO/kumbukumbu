# 0059. Python in a note runs in the browser, in a Worker that connects nowhere

- **Date:** 2026-11-30
- **Status:** Accepted
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [Python in notes (preview)](../superpowers/specs/2026-11-30-python-preview-design.md)

## Context

0.8.0 brings Python in notes as a preview, to ask data scientists what they want: a ` ```python ` block that reads the note's front matter and tables, queries, other notes and CSV files, with pandas and matplotlib. Code in a note may come from someone else (a shared vault), and the app's policy compiles no WebAssembly and allows no `eval`. The server has no sandbox for running code.

## Decision

A block runs only on the user's click, in the browser, with Pyodide in a dedicated module Worker whose script carries a policy of its own: `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'none'` and the usual `none`s. The Worker can't connect anywhere, the app's origin included. The page hands it Pyodide's files and answers a fixed set of read-only calls with the user's rights; output comes back as text and PNG bytes and is never rendered as HTML. It is written into the note only with Keep output. Pyodide and its packages are pinned in the image, checked against their SHA-256 at build.

## Why

- **The Worker connects nowhere**, so whatever a block reads it can't send away: the only way out is the output the user sees. That makes running someone else's code a question of reading, which the user's rights already answer.
- **A policy of its own**, as the password hash worker's (`KdfWorkerPolicy`): `wasm-unsafe-eval` for this one script, the page and every other script still compile nothing. The spike showed Pyodide with numpy, pandas and matplotlib needs no `unsafe-eval`.
- **Not a sandboxed iframe:** it would need `frame-src` in the app's policy and a page of its own, for no isolation the Worker's `connect-src 'none'` doesn't already give.
- **Not on the server:** a real sandbox for arbitrary code there is far more than a preview, and agents would reach it.
- **In the image, not from a CDN or downloaded at run time:** signed with the image, works air-gapped, nothing asked of a third party.
- **Read-only:** writes are the delicate part; the preview asks first whether people need them.

## Consequences

- Agents don't run Python; they write blocks and read kept output.
- Data access is asynchronous (`await kumbu.query(…)`): a synchronous bridge would need cross-origin isolation for the whole app.
- The image grows by about 30 MB; the files are cached by the browser only on first use.
- A browser that applies the page's policy to the Worker can't run Python; we never loosen a policy for it.
- `KUMBU_PYTHON=false` switches it off.

## Correction (2026-11-30)

The 0.8.0 security review found that "connects nowhere" rested on one response header, which the Worker never checked, and that `script-src 'self'` still allows a module `import()` of the app's own origin, with the session's cookie. The decision stands; what holds it up is now more than the header (security architecture, "Python in notes"): the Worker removes every connecting API before Pyodide loads and runs nothing unless a real request to its own origin is refused at its start; the server refuses script and worker loads of `/api`, `/mcp` and `/dav`; and note code reaches no `import()` (no `eval`, and Pyodide keeps its import wrapper private). A run from Python may not search by meaning, so no text it read goes to an embedding provider.
