"""
---
type: filter
description: >
  Keeps a row when its value moved more than a band away from the last row kept, and drops the plateaus in
  between. Use it for sensor series that sit still for hours and matter when they change: a temperature that
  holds at 690 °C and drops to 550 °C keeps the drop and a few rows of the plateau.
params:
  column: { type: text, required: true, description: "The column of values" }
  band: { type: number, required: true, description: "How far a value must move from the last kept one to be kept" }
  sep: { type: text, default: ",", description: "The CSV's separator" }
input: csv
output: csv
---
Deadband compression, as process historians keep data. The first and the last row are always kept, and so is
every row without a value in the column (a gap is news too). Built into Kumbu²; copy it into your vault to change it.
"""
import sys

import pandas as pd

df = pd.read_csv(sys.stdin, sep=params["sep"])
values = pd.to_numeric(df[params["column"]], errors="coerce").to_numpy()
band = params["band"]

keep = []
last = None
for i, value in enumerate(values):
    if value != value:  # NaN: a gap
        keep.append(i)
    elif last is None or abs(value - last) > band:
        keep.append(i)
        last = value
if len(values) and (not keep or keep[-1] != len(values) - 1):
    keep.append(len(values) - 1)

df.iloc[keep].to_csv(sys.stdout, sep=params["sep"], index=False)
