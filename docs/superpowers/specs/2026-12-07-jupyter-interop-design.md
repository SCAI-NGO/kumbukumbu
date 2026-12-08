# Jupyter notebooks as notes, and back

- **Date:** 2026-12-07
- **Decided by:** Chris (item D14 of the 1.0.0 gap report, picked for Run 1; the run's defaults approved "passt perfekt")
- **ADR:** [0114](../../adr/0114-a-notebook-becomes-a-note-in-the-browser.md)

## 1. Why

Every Jupyter user arrives with `.ipynb` files. Today Kumbu² keeps one as a file like any other: a card with a download, nothing to read or run. The idea note *Campy Data Science 2026-11-29* planned the way in ("Import: Jupytext-style conversion of existing `.ipynb` to Markdown"), and unreadable `.ipynb` diffs are a top complaint in the notebook threads the gap report cites. The way out matters as much: a colleague who works in Jupyter gets a notebook, kept outputs included.

## 2. Goals and non-goals

- **Goal:** an uploaded `.ipynb` offers **Open as note**: a note beside it with the notebook's Markdown cells as text, code cells as Python blocks, text, table and figure outputs as kept output (ADR 0059, 0079).
- **Goal:** **Export as .ipynb** in a note's menu (Read mode) downloads the note as a notebook, kept outputs included.
- **Non-goal:** keeping the two in step. Open as note makes a new note once; the notebook stays as it was. A second Open as note makes a second note ("Lab 2").
- **Non-goal:** notebooks before nbformat 4 (2015). They are refused with a sentence that says to open and save them in Jupyter first.
- **Non-goal:** widgets, JavaScript, LaTeX and other rich outputs. They are left out; their `text/plain`, where the output has one, is kept instead.
- **Non-goal:** agents. `sh` has no conversion; an agent reads a notebook's JSON with `cat` as today, and the note once someone opened it.

## 3. Open as note

1. **Where:** the lightbox shows a `.ipynb` as its file card with the sentence "A Jupyter notebook. Open it as a note beside it to read and run it here; the notebook stays as it is." and an **Open as note** button above **Download**, and the same item in its ⋯ menu. Only for people who may write in the folder, only for the file as it is now (not an earlier version or a checkpoint's), and only online. *Why:* opening a file from the tree lands in the lightbox, so the action is where the file is looked at; a menu item in the tree as well would add a second place for an action taken once per notebook.
2. **Name:** the note is named after the notebook (`Lab.ipynb` → `Lab.md`), in its folder; if that name is taken, `Lab 2.md`, `Lab 3.md`… *Why:* the note and the notebook lie side by side and are found together; a number rather than "Copy of" because nothing was copied.
3. **Order:** figures and cell attachments first, then the note, which is created and never replaces one. A file of a figure's name is replaced at its version, as Keep output does. *Why:* the note never links to a file not yet written, as for Keep output.
4. **Afterwards** the note opens in Read mode. A refusal (not JSON, not a notebook, nbformat 3, more than a note's 1 MiB) is said on the card in a sentence and nothing is written.

### Mapping, notebook to note

| Notebook | Note |
|---|---|
| Markdown cell | its text, as it is |
| Markdown cell attachment (`attachment:shot.png`, PNG or JPEG) | `<note>-attachment-<cell>-<name>` next to the note, the link rewritten |
| Code cell | a fenced block in the kernel's language (` ```python `), longer than any backtick run in it; empty cells are left out |
| `stream`, `execute_result` / `display_data` text | the kept output's ` ```output ` fence |
| `error` | its traceback, terminal colours removed, in the fence |
| `image/png`, `image/jpeg` | a figure file next to the note, named as Keep output names it (`<note>-output-<block>-<n>.png`) |
| `text/html` holding one table (pandas) | a Markdown table, its cells as text |
| anything else | its `text/plain`, else left out |
| raw cell | a ` ```raw ` block; a first raw cell of front matter (`---` … `---`) becomes the note's front matter, as Jupytext writes it |

Each code cell's outputs end with Keep output's end marker, without a time (the notebook doesn't say when it ran). Within one cell the outputs come in Keep output's order: text, then tables, then figures.

*Why Keep output's writer:* the outputs are someone else's, as a block's output is; `keptText` already escapes Markdown syntax in text and cells and drops what nobody sees (audit 0.8.0 D6). HTML is never written: a pandas table is read with `DOMParser` (which runs no script and loads nothing) into cells of text, any other HTML falls back to its plain text.

## 4. Export as .ipynb

In the note's menu, Read mode, beside **Print or save as PDF…** (it acts on the text Read mode shows, as Print does). The note becomes nbformat 4.5 with Python's kernel (`python3`):

- text between Python blocks → Markdown cells; a ` ```python ` or ` ```py ` block at the top level → a code cell, never run (`execution_count: null`); other fences stay in the Markdown;
- its kept output → the cell's outputs: the fence's text as `stdout`, tables as `text/markdown`, figures read from next to the note as `image/png` / `image/jpeg` with their alt text as `text/plain`; tables and figures only when the end marker closes the output, as Read mode frames it; a kept chart (ADR 0113) goes out as its table, its block id, chart block and embed are left out; the marker's provenance (ADR 0105) is not carried over;
- front matter and ` ```raw ` blocks → raw cells.

A figure link that leaves the note's folder (a `/`, a `\`, a scheme, a leading dot) or a file that can't be read is left out. The file downloads as `<note>.ipynb`, made in the page. What is exported and opened again gives back the same note (a test).

## 5. UX review

1. *Is the action findable?* It is the card's first button, amber as the lightbox's accent, with the reason in one sentence above it. Yes.
2. *Does the reader know what happens to the notebook?* The sentence says it stays as it is. Yes.
3. *What if the note's name is taken?* A number, never a replacement. Covered.
4. *Feedback while it works?* The button says "Opening…" and is disabled; then the note opens. A failure stays on the card as an alert.
5. *Export's name:* "Export as .ipynb", the extension people search for, not "Jupyter…".
6. *Mobile:* both live in places that already work at 380 px (the card, the ⋯ menu).

## 6. Manual verification

1. Upload a notebook with Markdown, a pandas DataFrame, a matplotlib figure, a traceback and a cell attachment. Open it from the tree, press **Open as note**: the note opens beside it with the text, a Python block per cell, the table as a table, the figure under its block, the traceback in the output, the attachment as an image.
2. Run the blocks in Read mode, **Keep output**: the imported output is replaced, not doubled.
3. Open the same notebook again: `Lab 2.md`.
4. **Export as .ipynb** from the note's menu, open the file in JupyterLab or VS Code: Markdown, code, text, table and figure are there.
5. Upload a file named `x.ipynb` that isn't JSON: the card says so, nothing is written.
6. As a read member of a shared vault: no Open as note.
