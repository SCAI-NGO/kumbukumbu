---
name: write-data-science-query
description: Write a ```python block for the user that analyses their notes' tables, queries and CSV files with pandas and plots them with matplotlib. Use when the user wants numbers, statistics, a comparison or a plot from their data ("average per month", "plot my runs", "which column correlates"), more than a query or a table formula gives.
---
# Write a Python block

Python in notes: the user runs a ```python block in their browser, and the `kumbu` module reads their vault from it. If a call here fails in a way this skill doesn't explain, say so rather than guess.

1. Find the data: sh `query properties <folder>` and `query ls` for what the notes say, `cat` the note to see its tables (a table's `^block-id` is on the line after it), `ls` for CSV files. Read a few rows before you write code against a column: names, units, decimal commas, empty cells.
2. Prefer a query or a table formula where it is enough: a list of notes by their properties is a query (skills cat create-query), a sum or an average of one table's column a formula in the table. Python is for what they can't: statistics over many rows, joins of two sources, reshaping, plots.
3. Write the block, and put it in the note with the write tool, where the user wants the result. Every call of the `kumbu` module that reads is a coroutine and takes `await`; without it you get a coroutine, not data. The module is there without `import`, and `import kumbu` works too.

   | Call | Gives |
   |---|---|
   | `kumbu.note_path`, `kumbu.frontmatter` | this note's path and front matter (a `dict`), read when the run starts. |
   | `await kumbu.table(ref=0, note=None)` | a table of this note, or of `note`, as a DataFrame; `ref` is its index (0 the first) or its block id (`"^dezember"`). |
   | `await kumbu.tables(note=None)` | every table of the note, a list of DataFrames. |
   | `await kumbu.note(path)` | another note: `.path`, `.frontmatter`, `.text` (Markdown without front matter) and `await .table(ref)`. |
   | `await kumbu.query(path, view=None, **args)` | runs a named query with its parameters as keyword arguments: a DataFrame of the view's columns, with `file.path` as its index. |
   | `await kumbu.csv(path, **options)` | a CSV file of the vault, read with `pandas.read_csv(…, **options)`: `sep=";"`, `decimal=","`. |
   | `await kumbu.file(path)` | a file's bytes. |
   | `await kumbu.use(path, name=None)` | a `.py` file of the vault as a module (`h = await kumbu.use("lib/helpers.py")`), which `import` then finds too: for helpers several notes share. |
   | `kumbu.show(df)` | shows a DataFrame or Series as a table in the output. Not a coroutine. |
   | `kumbu.chart(df, x="time", y=["T_hot"], kind="line")` | draws one or more DataFrames (a dict or list of them overlays runs; `align="start"` shifts each to start at 0) as Kumbu²'s own interactive chart; `kind` line, xy, bar or pie, `right=` series on a second axis, `lines={"target": 690}` limit lines, `events={"off": 120, "swap": (300, 420)}` marks and spans. A unit in a column's name, `T_hot [°C]`, labels the axis. Prefer it to matplotlib for line, bar and pie charts: the user can keep it as a live table and chart. Not a coroutine. |

   - Paths are vault paths (`/Work/Data/run.csv`); a relative one is relative to the note's folder.
   - Types: a table's columns are typed by their format. Numbers are numbers, a percent is the fraction its cell holds (a cell `12%` holds `0.12`, so multiply by 100 to show a percentage), dates are `datetime64`, everything else is text. Where the format says nothing, a column is a number, date or bool only if every non-empty cell is a plain value of that kind; a number with a leading zero (`007`) or more than 15 digits stays text, as an identifier would. An empty header is `column_N` (N its position, from 1) and a repeated one is `A`, `A.1`, `A.2` in column order, so address columns by those names. An empty cell is a missing value of its column's type: `None` in a text column, `NaN` in a number column, `NaT` in a date column and `<NA>` in a bool column; use `dropna()` or `fillna()` as usual.
   - A query's arguments are `str`, `int`, `float`, `bool`, `date` or `datetime`, or a list of them for a multitext parameter; anything else is a `TypeError`. A query gives all its rows, up to 100,000.
   - Failures are exceptions with a sentence: `kumbu.NotFound`, `kumbu.NotAllowed`, `kumbu.TooLarge` (a file over 50 MB, a query over 100,000 rows), `kumbu.QueryFailed` (the engine's message and position). Nothing in the module writes: the block can't change a note.
   - The packages are numpy, pandas, matplotlib and scipy (loaded the first time a block imports it, which takes a moment), and only those; import them as usual (`import pandas as pd`). There is no network, no file is written, and no package can be installed: if the analysis needs scikit-learn, say so and do it with numpy, pandas and scipy, or ask the user.
   - Output: what the block prints, and the value of its last expression as a notebook shows it; a DataFrame or Series there, or in `kumbu.show`, is a table. Every figure open when the block ends is shown (`plt.show()` does nothing, so leave it out); give each a title and axis labels, as they become its alternative text, shown under it (at most 300 characters). Bounds: 1 MB of text, 20 figures, 1,000 rows by 50 columns of a table. Beyond them the output says it is cut, so aggregate or `head()` first rather than print a big frame.
   - Variables stay for the next block of the same note until the user stops or restarts Python, so a second block can use `df` of the first; write each block so that it also runs alone when that costs one line.

   A table by its block id, with a plot:

   ```python
   import matplotlib.pyplot as plt

   df = await kumbu.table("^dezember")
   df = df.sort_values("Day")
   df["Running total"] = df["Spent"].cumsum()

   fig, ax = plt.subplots()
   ax.plot(df["Day"], df["Running total"], marker="o")
   ax.set_title("Spending in December")
   ax.set_xlabel("Day")
   ax.set_ylabel("Running total")

   df["Spent"].describe()
   ```

   A query with parameters, then its numbers by group:

   ```python
   hours = await kumbu.query("/Work/Queries/Hours.md", project="Alpha", month=11)
   kumbu.show(hours.groupby("Person")["Hours"].agg(["count", "sum", "mean"]).round(1))
   ```

   A CSV with a semicolon and a decimal comma:

   ```python
   import matplotlib.pyplot as plt

   runs = await kumbu.csv("/Work/Data/runs.csv", sep=";", decimal=",")
   kumbu.show(runs.describe())

   fig, ax = plt.subplots()
   ax.hist(runs["Distance"], bins=12)
   ax.set_title("Distances")
   ax.set_xlabel("Distance (km)")
   ax.set_ylabel("Runs")
   ```

   An experiment that computes its own results and shows them as a table to keep, here the code lengths of a Huffman coding by single characters against one by pairs of characters:

   ```python
   import heapq
   import itertools
   from collections import Counter

   import pandas as pd


   def huffman_bits(symbols):
       """The bits a Huffman coding needs for the symbols, and how many different ones there are."""
       freq = Counter(symbols)
       if len(freq) == 1:  # one symbol still needs a bit each
           return len(symbols), 1
       tie = itertools.count()  # equal weights are then never compared further
       heap = [(n, next(tie)) for n in freq.values()]
       heapq.heapify(heap)
       bits = 0
       while len(heap) > 1:
           a, _ = heapq.heappop(heap)
           b, _ = heapq.heappop(heap)
           bits += a + b  # a merge adds one bit to every symbol below it
           heapq.heappush(heap, (a + b, next(tie)))
       return bits, len(freq)


   def bigrams(text):
       # Pairs side by side; an odd last character is a symbol of its own.
       return [text[i:i + 2] for i in range(0, len(text), 2)]


   texts = {
       "Pangram": "the quick brown fox jumps over the lazy dog",
       "Repetitive": "abababababababababababababababab",
       "Prose": "to be or not to be that is the question whether tis nobler in the mind to suffer",
   }

   rows = []
   for name, text in texts.items():
       plain, plain_symbols = huffman_bits(list(text))
       paired, paired_symbols = huffman_bits(bigrams(text))
       rows.append({
           "Text": name,
           "Characters": len(text),
           "Plain bits": plain,
           "Bigram bits": paired,
           "Saved (bits only)": f"{1 - paired / plain:.0%}",
           "Plain symbols": plain_symbols,
           "Bigram symbols": paired_symbols,
       })

   # "Saved" counts the bits of the coded text alone, not the code table that has to be stored too; the symbols columns show how big it gets.
   pd.DataFrame(rows)
   ```

   Don't write the user's data into the block: read it through the module, so the block still works when the data changes. Texts or numbers the experiment makes up itself, as above, belong in the block.
4. Agents can't run it: nothing in your tools executes Python in a note; it runs in the user's browser, when they press Run on the block. So say that you wrote the block and where, and ask them to run it, and, if they want the result in the note, to press Keep output. That button is offered only in Read mode, and only to people who may write the note: in the block editor, or in a vault they can only read, the output is shown but can't be kept. Don't claim a result you haven't seen, and don't compute it yourself and present it as the block's.
   - Keep output writes the output right after the block: the text in an ```` ```output ```` block, each table as a Markdown table, each figure as a PNG next to the note (`<note name>-output-<block number>-<figure number>.png`), linked with its alternative text, ending with the line `<!-- end of output, ran <time>, code <hash>, with <Python, Pyodide and package versions>, read <sources> -->` (older keeps wrote less: only the time, or `<!-- end of output -->`). `code` is the first 16 hex digits of SHA-256 over the block's code; `read` lists what the run read, each `/Vault/path@version` (a note or file at that version; `history <path>` shows whether it is still the current one), `query:/Vault/path` or `this:…` (the note's own tables). If the code or a source has changed since, the output is out of date: say so, and ask the user to run the block again rather than reasoning from the old numbers. Another keep replaces all of it, so never edit inside it, and put your own text after the marker, not before.
   - ` ```python output ` (the word `output` after the language) marks a block whose readers want only its output: Kumbu² folds its code where the note is read and leaves it out of print. Use it for reports to people who don't read code.
   - After they have kept it, `cat` the note and read the output to go on: explain the numbers, write the next block, or put the finding in prose. Cells in a kept table have Markdown's special characters backslash-escaped, so `a_b` reads `a\_b`.
5. If the block fails, the user sees a traceback with the block's own line numbers; ask them for it, or for the kept output, and fix the block. A block that is too slow can be stopped by the user, and Python then starts afresh with its variables gone.

Without write on that vault (the write tool refuses), don't look for another way: give the user the block, and they add it to their note.
