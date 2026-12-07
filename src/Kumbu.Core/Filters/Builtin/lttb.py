"""
---
type: filter
description: >
  Thins a series to a number of rows chosen so that a chart of them looks like a chart of all of them
  (Largest-Triangle-Three-Buckets), peaks and dips kept. Use it to chart or table a long series that is too
  big to read, when its shape matters more than every value.
params:
  column: { type: text, required: true, description: "The column of values" }
  x: { type: text, description: "The column of times or positions; left out, the row order" }
  points: { type: number, default: 1000, min: 3, description: "How many rows to keep" }
  sep: { type: text, default: ",", description: "The CSV's separator" }
input: csv
output: csv
---
Sveinn Steinarsson's algorithm (2013): the first and the last row, and from each of the buckets between them
the row that makes the largest triangle with the row kept before and the mean of the next bucket. Rows without
a value in the column are left out. A series with no more rows than points comes back whole. Built into
Kumbu²; copy it into your vault to change it.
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

points = int(params["points"])
n = len(y)
if n <= points:
    keep = np.arange(n)
else:
    keep = np.empty(points, dtype=int)
    keep[0], keep[-1] = 0, n - 1
    edges = np.linspace(1, n - 1, points - 1).astype(int)
    a = 0
    for i in range(points - 2):
        start, end = edges[i], edges[i + 1]
        if i + 2 < len(edges):
            next_start, next_end = edges[i + 1], edges[i + 2]
        else:
            next_start, next_end = n - 1, n
        mean_x = x[next_start:next_end].mean()
        mean_y = y[next_start:next_end].mean()
        area = np.abs((x[a] - mean_x) * (y[start:end] - y[a]) - (x[a] - x[start:end]) * (mean_y - y[a]))
        a = start + int(np.argmax(area))
        keep[i + 1] = a

df.iloc[keep].to_csv(sys.stdout, sep=params["sep"], index=False)
