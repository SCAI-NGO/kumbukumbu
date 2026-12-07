"""
---
type: filter
description: >
  Keeps the turning points of a series so that a straight line between kept rows never misses a dropped value by
  more than a deviation (swinging door compression, as process historians store data). Use it for slow, smooth
  signals where trends and turns matter, to shrink them a lot with a known error.
params:
  column: { type: text, required: true, description: "The column of values" }
  deviation: { type: number, required: true, min: 0, description: "The most a dropped value may lie off the line between kept rows" }
  x: { type: text, description: "The column of times or positions, ascending; left out, the row order" }
  sep: { type: text, default: ",", description: "The CSV's separator" }
input: csv
output: csv
---
Bristol's algorithm (1990). The rows must be in the order of x. Rows without a value in the column are left
out. The first and the last row are always kept. Built into Kumbu²; copy it into your vault to change it.
"""
import sys

import numpy as np
import pandas as pd

df = pd.read_csv(sys.stdin, sep=params["sep"])
y_all = pd.to_numeric(df[params["column"]], errors="coerce")
df = df[y_all.notna().to_numpy()]
y = y_all.dropna().to_numpy(dtype=float)
if params["x"]:
    column = df[params["x"]]
    numeric = pd.to_numeric(column, errors="coerce")
    x = numeric.to_numpy(dtype=float) if numeric.notna().all() else pd.to_datetime(column).astype("int64").to_numpy(dtype=float)
else:
    x = np.arange(len(y), dtype=float)

deviation = params["deviation"]
n = len(y)
keep = [0] if n else []
if n > 1:
    x0, y0 = x[0], y[0]
    upper, lower = -np.inf, np.inf
    for i in range(1, n):
        dx = x[i] - x0
        if dx <= 0:
            continue
        upper = max(upper, (y[i] - y0 - deviation) / dx)
        lower = min(lower, (y[i] - y0 + deviation) / dx)
        if upper > lower:
            keep.append(i - 1)
            x0, y0 = x[i - 1], y[i - 1]
            dx = x[i] - x0
            upper = (y[i] - y0 - deviation) / dx if dx > 0 else -np.inf
            lower = (y[i] - y0 + deviation) / dx if dx > 0 else np.inf
    if keep[-1] != n - 1:
        keep.append(n - 1)

df.iloc[sorted(set(keep))].to_csv(sys.stdout, sep=params["sep"], index=False)
