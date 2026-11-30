# Campy Data Science

A lab notebook in Markdown: data fetched from the web, tables that compute, Python that runs in your browser, and charts, every step a note you and your agents can read. Science for the fun of it, without the pandas boilerplate scattered over a dozen files.

Kumbu² 0.8.0 brings the pieces as previews. Tell us what you'd need from them.

## The experiments

```base
filters:
  and:
    - file.inFolder("Experiments")
    - type == "experiment"
views:
  - type: table
    name: Experiments
    order: [file.basename, question, status, finding]
    sort:
      - property: file.basename
        direction: ASC
```

1. **[The Keeling curve](/Experiments/01%20The%20Keeling%20curve.md)** goes the whole way: a named source fetches NOAA's CO₂ measurements into the vault, Python fits a trend and plots it, and a table with formulas and a chart shows how the rise speeds up.
2. **[Bigram Huffman](/Experiments/02%20Bigram%20Huffman.md)** asks whether a Huffman code over pairs of characters beats one over single characters. Python takes its texts from a query over the notes in Corpus, and keeps its results as a table.

## What is where

- **Sources** holds the named sources: notes that say where data comes from on the web and where it goes in the vault. An agent fetches one with `curl`, after you allowed the site in Settings → "Fetching from the web".
- **Data** holds what they fetched, as files. The vault comes with a copy, so the experiments work before you fetch anything.
- **Queries** holds named queries, in Obsidian's Bases format. The table above is a query too, inside this note.
- **Corpus** holds public domain texts for the Huffman experiment. Add your own.
- **Experiments** holds the lab notebook, one note per question: hypothesis, method, code, output, finding.

## Try it with your agent

- "List the experiments in Campy Data Science and their findings."
- "Fetch the Mauna Loa CO2 source again, and tell me what changed in the file."
- "Write a Python block in the Keeling curve note that compares the 1990s with the 2010s month by month." Agents write Python blocks but don't run them: you press Run, and Keep output when you want the result kept for them.

## Licences

The notes are part of Kumbu² and share its licence, the AGPL 3.0 or later. The texts in Corpus are in the public domain, transcribed by Project Gutenberg. The CO₂ data are NOAA's, free to use with the credit in the source note.
