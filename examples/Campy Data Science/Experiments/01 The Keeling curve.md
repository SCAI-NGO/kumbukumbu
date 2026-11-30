---
type: experiment
question: How fast is CO₂ in the air rising, and when does it pass 450 ppm?
status: done
finding: The rise more than doubled, from 1.1 ppm a year (1960s to 1970s) to 2.5 ppm a year now; 450 ppm around 2033.
target_ppm: 450
tags: [experiment, climate]
---
# The Keeling curve

Since 1958 the observatory on Mauna Loa, Hawaii, has measured the carbon dioxide in the air, the longest record of its kind: the Keeling curve, after Charles David Keeling, who started it. This note goes from the raw data on the web to a finding, every step in the note and in Markdown.

**Hypothesis:** CO₂ isn't only rising, its rise is speeding up.

## 1. Fetch the data

The named source [Mauna Loa CO2](/Sources/Mauna%20Loa%20CO2.md) knows where NOAA publishes the annual means and where the file goes: `Data/co2-annual.csv`. Ask your agent:

> Fetch the Mauna Loa CO2 source.

It runs `curl "/Campy Data Science/Sources/Mauna Loa CO2.md"`. The file goes straight into the vault, and none of it passes through the model: the agent gets one line back, with the path, size and version.

The first time, the answer is that `gml.noaa.gov` isn't among the sites you let your agents fetch from, with a link. Open it, check the host, and confirm. Your agent's app needs "May fetch from the web" too (Settings → Access, beside its rights; off by default), and says so with a link if it hasn't. Only you can give either. Every fetch after that is in the vault's fetch log (the vault's ⋯ menu, "Fetch log…"), and every new version of the file is in its history, so `diff` shows what NOAA changed.

The vault comes with a copy fetched on 30 November 2026, so the next steps work before you fetch anything.

## 2. Look at it with Python

Press **Run**. The first run loads Python into your browser (30 MB, once). It reads the CSV, fits a trend through the last 30 years, and sums the years up by decade. The block reads `target_ppm` from this note's properties: change it there and run again.

```python
import numpy as np
import matplotlib.pyplot as plt

co2 = await kumbu.csv("../Data/co2-annual.csv", comment="#")
target = kumbu.frontmatter["target_ppm"]

# A quadratic trend through the last 30 years, carried forward
recent = co2[co2.year > co2.year.max() - 30]
trend = np.poly1d(np.polyfit(recent.year, recent["mean"], 2))
ahead = np.arange(co2.year.max() + 1, 2101)
above = ahead[trend(ahead) >= target]

first, last = co2.iloc[0], co2.iloc[-1]
print(f"{first.year:.0f}: {first['mean']:.1f} ppm, {last.year:.0f}: {last['mean']:.1f} ppm")
print(f"The trend passes {target} ppm in {above[0]}." if len(above) else f"The trend stays below {target} ppm until 2100.")

fig, ax = plt.subplots(figsize=(8, 4))
ax.plot(co2.year, co2["mean"], label="Annual mean")
ax.plot(ahead[:25], trend(ahead[:25]), "--", label="Quadratic trend")
ax.axhline(target, color="grey", linewidth=0.8)
ax.set(title="CO₂ at Mauna Loa", xlabel="Year", ylabel="ppm")
ax.legend()
fig.tight_layout()

# Decades from the 1960s on (1959 alone would be the 1950s)
decades = (co2[co2.year >= 1960]
           .assign(Decade=lambda d: d.year // 10 * 10)
           .groupby("Decade")
           .agg(Mean=("mean", "mean"), Middle=("year", "mean"), Years=("year", "count"))
           .round(2)
           .reset_index())
decades
```

```output
1959: 316.0 ppm, 2025: 427.4 ppm
The trend passes 450 ppm in 2033.
```

| Decade | Mean | Middle | Years |
| --- | --- | --- | --- |
| 1960 | 320.29 | 1964.5 | 10 |
| 1970 | 330.86 | 1974.5 | 10 |
| 1980 | 345.65 | 1984.5 | 10 |
| 1990 | 360.58 | 1994.5 | 10 |
| 2000 | 378.77 | 2004.5 | 10 |
| 2010 | 400.41 | 2014.5 | 10 |
| 2020 | 420.36 | 2022.5 | 6 |

![Figure 1: CO₂ at Mauna Loa (x: Year, y: ppm)](01%20The%20Keeling%20curve-output-1-1.png)

<!-- end of output -->

**Keep output** wrote what you see above into the note: the text as an `output` block, the table as a Markdown table, the figure as a PNG next to the note. Agents read it with `cat`, Obsidian shows it, and pressing Keep output again replaces it.

## 3. Compute with the table

The decades, copied from the output into a table of their own. Open it in the table editor (Write mode, then the table): **Change** and **Per year** are formulas, and their cells show them while they have the focus. `prev` is the row above, so each decade is compared with the one before it. Per year divides by the distance between the decades' middle years, as the 2020s have only six years so far. The settings comment above the table keeps the formulas, the number formats, the summary row and the chart; the cells keep the computed values, so an agent reading the note sees results.

<!-- kumbu:table
formats:
  Mean: number:2
  Middle: number:1
  Change: number:2
  Per year: number:2
formulas:
  Change: "if(prev, Mean - prev.Mean, null)"
  Per year: "if(prev, Change / (Middle - prev.Middle), null)"
summaries:
  Years: Sum
  Per year: Max
chart:
  type: bar
  title: CO₂ rise per year, by decade
  x: Decade
  series:
    Per year: "#c2410c"
-->
| Decade | Mean | Middle | Years | Change | Per year |
|---|--:|--:|--:|--:|--:|
| 1960 | 320.29 | 1964.5 | 10 |  |  |
| 1970 | 330.86 | 1974.5 | 10 | 10.57 | 1.057 |
| 1980 | 345.65 | 1984.5 | 10 | 14.79 | 1.479 |
| 1990 | 360.58 | 1994.5 | 10 | 14.93 | 1.493 |
| 2000 | 378.77 | 2004.5 | 10 | 18.19 | 1.819 |
| 2010 | 400.41 | 2014.5 | 10 | 21.64 | 2.164 |
| 2020 | 420.36 | 2022.5 | 6 | 19.95 | 2.49375 |
^decades

In the table editor, **Chart** shows the rise per year as bars, and saves them as SVG or PNG next to the note.

## Finding

Confirmed. CO₂ rose by 1.1 ppm a year from the 1960s to the 1970s, and by 2.5 ppm a year from the 2010s to the 2020s: the rise more than doubled, and it grew from each decade to the next (from the 1980s to the 1990s only just). Carried forward, the last 30 years pass 450 ppm around 2033.

The quadratic trend is a sketch, not a forecast: it says where the last 30 years point, and nothing about what we do next.

## Data and licence

Annual mean CO₂ at Mauna Loa: Dr. Xin Lan, NOAA Global Monitoring Laboratory ([gml.noaa.gov/ccgg/trends](https://gml.noaa.gov/ccgg/trends/)), and Dr. Ralph Keeling, Scripps Institution of Oceanography ([scrippsco2.ucsd.edu](https://scrippsco2.ucsd.edu/)). Data of a US government agency, free to use; NOAA asks for this credit. The file's header says more.
