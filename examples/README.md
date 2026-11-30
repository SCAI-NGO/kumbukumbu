# Example vaults

Vaults to import into Kumbu² and play with. Each folder here is one vault.

## Campy Data Science

A lab notebook that shows the data side of 0.8.0 from end to end: a named source fetches NOAA's CO₂ measurements with `sh curl`, a Python block (run in the browser) fits a trend and plots it, a table computes with formulas and draws a chart, and a query over notes feeds a second experiment, bigram against plain Huffman coding. Start with `Welcome.md`.

**Add it** in the web app: Settings → "Your data" → **Add example vault…**. The app ships the vault as a ZIP (built from this folder, `web/vite.config.ts`) and imports it as any ZIP: a vault `Campy Data Science`, or merged into the one you have. The notes expect that name (the named source writes to `/Campy Data Science/Data/`).

A ZIP of your own works too, with "Import vaults…":

```sh
cd examples && zip -r ../campy-data-science.zip "Campy Data Science"
```

Or copy the folder into `vaults/` before the first start (see Quickstart in the main README); that way only the notes are seeded, not the CSV and the figures, so fetch the data first.

**What it needs:** Python blocks run where `KUMBU_PYTHON` isn't `false`; fetching needs `KUMBU_CURL=true` on the server and `gml.noaa.gov` among your allowed sites (Settings → "Fetching from the web"), and "May fetch from the web" on for the agent's app (Settings → Access). Without either, the notes still read well: the outputs are kept in them, and the vault brings a copy of the data.

**Licences:** the notes share Kumbu²'s licence, the AGPL 3.0 or later. The texts in `Corpus/` are in the public domain (transcriptions by Project Gutenberg). The CO₂ data are NOAA's, free to use with the credit given in `Sources/Mauna Loa CO2.md`.

`web/src/examples.test.ts` checks that every table here holds the values its formulas compute.
