# Embeddable charts: a table's chart in Read mode, anywhere in the vault

- **Date:** 2026-12-07
- **Status:** Accepted, for 1.0.0
- **Decisions:** ADR 0091; builds on the chart preview ([spec](2026-11-29-chart-preview-design.md), ADR 0056), the table's settings comment (ADR 0052) and block references ([Mermaid and parity spec](2026-11-12-mermaid-and-parity-design.md) §4)

## 1. Scope

The maintainer (2026-12-07): every table has a chart; make it embeddable, referenced from elsewhere and drawn in Read mode "from source", updating when the table changes. And: a chart may also be laid out on its own, so one table can have several chart views. And: the chart editor copies out the ready-made block, so the editor is the tool to design a chart with.

- **In:** a chart block that draws a table of the same or another note of the vault, as the table's own chart or as a view of its own; drawn live in Read mode; "Copy chart block" in the table editor's chart view.
- **Out:** editing a view in place (its block is edited as text, or designed in the table's editor and copied again); a chart of a query's result embedded this way (a query embeds as its block, ADR 0063); charts in published copies; filters in a view.

## 2. The block

```markdown
<!-- kumbu:chart -->
![[Sales#^q3]]
```

An HTML comment that is `kumbu:chart`, on the line right above an embed of a note's table by its block id, the embed alone on its line. The table is named as every block is: Obsidian's `^id` on the line below it, or after one blank line (Mermaid and parity spec §4.1).

- **Empty**, the comment draws the table's own chart (its `chart` section), or its first guess where it has none (chart preview §4.1).
- **With settings**, it draws a view of its own. The lines between `<!-- kumbu:chart` and `-->` are the keys of a table's `chart` section, at their top level, read by the same reader:

  ```markdown
  <!-- kumbu:chart
  type: pie
  title: Cost share
  x: Month
  series:
    Cost: ""
  rotation: 90
  -->
  ![[Sales#^q3]]
  ```

  A view replaces the table's chart whole, never merges with it: what a block draws can be read off the block. What isn't understood is left out, never refused, as in the table's own section.
- **The same note:** `![[#^q3]]`, or the note's own name.
- **Why a comment above an embed** (ADR 0091): the embed is a real link, so it is in backlinks and the graph, `mv` rewrites it when the table's note moves or is renamed, and Obsidian shows the embedded table in its place. A ` ```chart ` block holding a link would be none of these. The comment follows `kumbu:table` above a table: one pattern for Kumbu²'s own settings, hidden in every reader.
- **Why by block id:** Kumbu² finds it already, formulas read other tables by it (table formulas spec §3), and it stays put when the table moves within its note or a heading is renamed. A table's position ("the second table") would break on every insert above it.

## 3. Drawn in Read mode

In the note shown, the block is the app's embed card (as an embedded note's): "↳ Sales › ^q3" as its way to the table's note, which opens at the table, then the chart as the editor draws it, with **Chart data** folded above it (chart preview §2, §6).

- **Live from source.** The table's note is read with the reader's own session; its formula columns hold their values as Read mode computes them, at the reader's clock. Where the table's note changes elsewhere (an agent, another device, **Update from source**), the card reads it again and draws anew without being asked: a chart is a picture, not text under the reader's eye. A chart of the note shown itself follows that note's view, as everything else of it.
- **Sort and filter left out.** A Read-mode view's sort and filter (ADR 0089) are one reader's, on one device: an embed shows the same chart to everyone who may read the table. **One rule:** the chart draws the table as written.
- **Nothing to draw:** the card says why, in the editor's words, naming the column at fault (chart preview §4).
- **A wrong reference** says what is wrong: the note can't be read (in the app's words for not found, not allowed, locked, offline); "Sales has no table with the block id ^q3."; an embed without a block id, "A chart names its table by the table's block id, as in ![[Sales#^id]]."

**Where it stays an embed:** inside an embedded note (one level deep, as every embed), in a checkpoint and in a published copy, the block is what the embed is there: a link, or the published note. The fair copy takes the comment out with every other comment. In Write mode it is its text.

## 4. Permissions

The chart is only as readable as its table. The card reads the table's note as the reader, so a reader without the right to it sees only why, never a value; no server path is added, and nothing is copied into the embedding note. A chart embeds a table of the same vault, as every embed does: a link names a note of its own vault.

## 5. Copy chart block

The table editor's chart view gets **Copy chart block** beside its downloads: the chart as it is shown (the first guess where the table has none) as a chart comment with its settings, above the embed of the table, on the clipboard:

```markdown
<!-- kumbu:chart
type: bar
x: Month
series:
  Sales: "#257de0"
-->
![[Reports/Sales#^q3]]
```

- The embed names the note by its path in the vault, without `.md`, which every reader resolves.
- **A table without a block id** gets one, six letters and digits no `^id` of the note has, as Obsidian makes them; it is written below the table after a blank line with the table, on Done, and the message says so: "Copied. The table gets the block id ^k3x9qa when you press Done; then paste the block into any note of this vault."
- **Why the settings, not an empty comment:** the editor is the tool to design a view (the maintainer); what is copied is what is seen, and stays so when the table's own chart changes later. An empty comment, which follows the table's chart, is typed by hand.

## 6. UX review

Findings before the spec, with the decisions taken:

1. *A view in the comment or in the embed's alias (`![[Sales#^q3|pie]]`)?* The comment: an alias holds one word, and Obsidian shows it as the link's text.
2. *Merge a view with the table's chart (only `type: pie` changed)?* No, a view is whole: a merge makes the block's picture depend on two places.
3. *Read the table's changes live or on a click?* Live: the chart is the reason the person embedded the table, and redrawing it moves no text.
4. *The embed opens the table: at the table or at the note's top?* At the table, as a block reference does.
5. *Copy writes a block id: ask first?* No, it says so and writes it with Done, where Undo and Cancel still take it back.
