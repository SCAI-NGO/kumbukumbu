// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Core.Sh.Commands;

/// <summary>
/// How to program in Kumbu², for an agent that writes code for its user (ADR 0151): one static text, written for a model
/// rather than for people, behind <c>help code</c> and <c>help --code</c>. Each surface in short, the rest left to the
/// command help and the skills it names; CodeGuideTests fail the build when a name of the Python module goes missing.
/// </summary>
public static class CodeGuide
{
    public const string Text = """"
        code: programming in Kumbu², for agents

        All of it is text in a vault: you write it with the write and edit tools and read it with cat,
        which shows tables, settings comments and blocks as written. Tables, charts, queries and Python
        run in the user's browser when the note is shown; import filters run on the server. You can
        run queries (query execute) and filters (filter run), not Python blocks or table formulas: the
        app computes those, and writes a table's formula results into its cells.

        1. Tables
        A table is records: a row per record, a column per field. A settings comment ending on the line
        right above the header keeps its settings as YAML, columns by their header names:
          <!-- kumbu:table
          formats:
            Hours: number:2
          formulas:
            Balance: "if(prev, prev.Balance, tables.november.Balance.last() || 0) + Hours - Target"
          summaries:
            Hours: Sum
            Balance: "values.last()"
          chart:
            type: line
            x: Day
            series:
              Balance: "#257de0"
          -->
          | Day | Hours | Target | Balance |
          |---|--:|--:|--:|
          | 2026-12-01 | 8 | 7.7 | 0.3 |
          ^december
        - Cells hold raw values: 1234.5, 0.25 for 25 %, ISO dates (2026-12-01). formats: number[:0-6],
          currency:EUR[:0-6], percent[:0-6], date; anything else is text. A header may end in a unit,
          `T_hot [°C]`. The block id below the table (`^december`, on the next line or after one blank
          line) names it for formulas, embeds and Python.
        - formulas: one per column, in the Bases language of queries (help query lists every function,
          method and field). A formula sees the columns of its row bare (`Hours`), any name as
          `row["Target per day"]`; `prev`, the row above with its computed values (null in the first);
          `this`, the note's frontmatter (`this.rate`); `tables.<id>` or `tables["my-id"]`, another table
          of the same note, with `.rows`, `.summary` and each column as a list (`tables.november.Hours.sum()`).
          In filter, map and reduce: `value`, `index`, `acc`. Computed top to bottom in note order;
          nothing outside the note is reached. There are no formulas per cell.
        - summaries: Sum, Average, Min, Max, Median, Range, Stddev, Earliest, Latest, Empty, Filled,
          Unique, Checked, Unchecked, or a formula over `values` (the column, in note order).
        - Formula columns hold their results in the cells: when you add or change rows, compute the
          formula cells too and write them, or readers see old values until the app recomputes.
        - chart: type bar, line, xy or pie; title, x, series (column: colour), y and y2 (min, max), axis
          (column: right), lines (label: value, `750 right`), events (label: x, or `a..b` for a span),
          `events from: ^id` (a table of rows x, label, until).
        - Elsewhere in the note, `<!-- kumbu:chart -->` on the line right above an embed alone on its line
          draws a chart: `![[Note#^december]]` the table's own chart (the chart keys at the top level
          draw another), `![[data.csv]]` a CSV or TSV file up to 20 MB.
        - `source:` in the settings (`note:` a named source note, then its parameters) lets the user
          refill the table with Update from source (help curl).
        - Sorting and filtering in Read mode is the reader's view, never written to the note.

        2. Queries
        A note with `type: query` and `params` in its frontmatter and a ```base block (Obsidian Bases)
        is a named query: `query ls`, `query inspect`, `query execute <q> --param month=11`, `query check`;
        `query properties` lists the properties notes have. A parameter is read as `this.<name>`; a view
        may have a `chart` key as a table has. A ```base block in any note is drawn in Read mode.
        → help query (the language reference), skills cat create-query

        3. Python in notes
        A ```python block runs in the user's browser, in Pyodide in a Worker without network, when they
        press Run (or Run all). You write it; they run it. Packages: the standard library, numpy,
        pandas, matplotlib, and scipy (loaded when a block imports it); nothing else installs. A note's
        blocks share their variables until Python restarts.
        The `kumbu` module is there without an import. It only reads; every read is awaited:
          kumbu.note_path, kumbu.frontmatter     this note's path and frontmatter (a dict)
          await kumbu.table(ref=0, note=None)    a table as a DataFrame: 0 the first, or "^december";
                                                 of this note, or of the note at a path
          await kumbu.tables(note=None)          every table of the note, a list of DataFrames
          await kumbu.note(path)                 .path, .frontmatter, .text, await .table(ref), await .tables()
          await kumbu.query(path, view=None, **params)   a named query's rows, file.path as the index
          await kumbu.csv(path, **options)       pandas.read_csv's options (sep=";", decimal=",")
          await kumbu.file(path)                 a file's bytes
          await kumbu.use(path, name=None)       a .py file of the vault as a module, importable after
          kumbu.show(df)                         a DataFrame or Series as a table in the output
          kumbu.chart(data, x=None, y=None, kind="line", title="", right=None, align=None,
                      lines=None, events=None, y_min=None, y_max=None)
                                                 Kumbu²'s own chart: kind line, xy, bar or pie; data a
                                                 DataFrame, or a dict or list of them to overlay
                                                 (align="start" starts each at 0); lines={"max": 690},
                                                 events={"off": 120, "swap": (300, 420)}
          kumbu.NotFound, kumbu.NotAllowed, kumbu.TooLarge, kumbu.QueryFailed   what a read raises
        - Paths are vault paths (/Work/Data/run.csv); a relative one starts at the note's folder.
        - Output: what it prints, its last expression's value (a DataFrame as a table), and every open
          matplotlib figure, its title and labels as alternative text (plt.show() isn't needed).
          Bounds: 1 MB of text, 20 figures, 1,000 rows by 50 columns of a table.
        - Controls: Colab's `# @param` on a top-level assignment is a control in the block's bar, its
          value written into the code when changed:
            threshold = 80  # @param {type:"slider", min:0, max:200, step:5}
            unit = "°C"  # @param ["°C", "K"]
          also {type:"boolean"}, {type:"string"}, {type:"number"}, {type:"integer"}.
        - Keep output (the user's button) writes the output below the block: text, Markdown tables,
          figures as PNGs beside the note, a kumbu.chart as a table with a kumbu:chart block; it ends in
          `<!-- end of output, ran …, code <hash>, with …, read … -->`. If the code or a source it read
          changed since, it is out of date: ask for a run rather than reason from it. Never edit inside it.
        - ```python output folds the code where the note is read: for reports to people who don't read code.
        → skills cat write-data-science-query (how to write one, with examples)

        4. Import filters (when the server's admin turned them on)
        A filter is a Python script that reads its input on stdin and prints its output, run on the
        server in Pyodide (standard library, numpy, pandas, scipy) in a sandbox: no network, nothing of
        the vault but its input, a time and memory limit. Built in: deadband, lttb, outside, resample,
        spikes, swinging-door. Your own is a .py file whose docstring starts with a YAML header:
          ---
          type: filter
          description: Keeps the rows above a threshold. Use it for alarms.
          params:
            threshold: { type: number, default: 80 }
          input: csv
          output: csv
          ---
        and reads `params` (typed as a query's). `filter ls`, `filter inspect`, `filter run <f> <file>
        --arg k=v [-o <path>]`, and `curl <source> --filter <f>` on the way in. Without -o, filter run
        prints its result: the one way you run Python yourself, on a file of the vault.
        The write tool writes .py files anywhere in a vault, as it writes data files: filters, and
        helper modules for kumbu.use.
        → help filter, help curl

        5. More that is code
        - Templates: notes in the vault's Templates/ folder; {{title}}, {{date}}, {{time}},
          {{date:dddd, D MMMM YYYY}} (Moment's tokens) are filled in when the user inserts one. A folder's
          _template.md starts every new note made in it; Templates/Daily.md and Templates/Weekly.md
          start day and week notes.
        - Diagrams: a ```mermaid block is drawn in Read mode. Math: $…$ and $$…$$ (KaTeX). An SVG you
          write is drawn in the page (help attachments).
        - Fetching: `curl` brings data from the sites the user allowed into a file, never through you; a
          named source (`type: source`, `url`, `target`) keeps a fetch with its parameters (help curl).
        - Skills: a folder with SKILL.md and its scripts, instructions an agent follows (skills cat create-skill).
        - Blocks of other tools (Dataview, Templater) are shown, never run.
        """";
}
