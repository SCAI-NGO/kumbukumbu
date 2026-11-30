# Example vaults

Vaults to import into Kumbu² and play with. Each folder here is one vault.

## Campy Data Science

A lab notebook that shows the data side of 0.8.0 from end to end: a named source fetches NOAA's CO₂ measurements with `sh curl`, a Python block (run in the browser) fits a trend and plots it, a table computes with formulas and draws a chart, and a query over notes feeds a second experiment, bigram against plain Huffman coding. Start with `Welcome.md`.

**Import it** in the web app: zip the folder, then Settings → "Your data" → "Import vaults…". The folder's name becomes the vault's, and the notes expect it to be `Campy Data Science` (the named source writes to `/Campy Data Science/Data/`).

```sh
cd examples && zip -r ../campy-data-science.zip "Campy Data Science"
```

Or copy the folder into `vaults/` before the first start (see Quickstart in the main README); that way only the notes are seeded, not the CSV and the figures, so fetch the data first.

**What it needs:** Python blocks run where `KUMBU_PYTHON` isn't `false`; fetching needs `KUMBU_CURL=true` on the server and `gml.noaa.gov` among your allowed sites (Settings → "Fetching from the web"), and "May fetch from the web" on for the agent's app (Settings → Access). Without either, the notes still read well: the outputs are kept in them, and the vault brings a copy of the data.

**Licences:** the notes share Kumbu²'s licence, the AGPL 3.0 or later. The texts in `Corpus/` are in the public domain (transcriptions by Project Gutenberg). The CO₂ data are NOAA's, free to use with the credit given in `Sources/Mauna Loa CO2.md`.

`web/src/examples.test.ts` checks that every table here holds the values its formulas compute.
