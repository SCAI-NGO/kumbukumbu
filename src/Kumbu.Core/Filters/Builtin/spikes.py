"""
---
type: filter
description: >
  Keeps the rows whose value jumps away from the recent ones, by a rolling z-score, with some rows of context,
  and drops the rest. Use it when you don't know the normal range in advance, or it drifts: it finds what is
  unusual compared with the last window of rows.
params:
  column: { type: text, required: true, description: "The column of values" }
  window: { type: number, default: 60, min: 2, description: "How many rows before a row are its recent ones" }
  z: { type: number, default: 3, min: 0, description: "How many standard deviations from their mean make a spike" }
  around: { type: number, default: 0, min: 0, description: "Rows of context kept before and after each spike" }
  sep: { type: text, default: ",", description: "The CSV's separator" }
input: csv
output: csv
---
Each row is compared with the mean and standard deviation of the window of rows before it (not including
itself, so a spike doesn't hide itself). Rows before a full window, and windows that don't vary, are never
spikes. The first and the last row are always kept. Built into Kumbu²; copy it into your vault to change it.
"""
import sys

import numpy as np
import pandas as pd

df = pd.read_csv(sys.stdin, sep=params["sep"])
values = pd.to_numeric(df[params["column"]], errors="coerce")
window = int(params["window"])
before = values.shift(1).rolling(window, min_periods=window)
std = before.std()
z = (values - before.mean()) / std.where(std > 0)
spike = z.abs() > params["z"]
around = int(params["around"])
if around > 0:
    spike = spike.astype(int).rolling(2 * around + 1, center=True, min_periods=1).max().astype(bool)
keep = spike.to_numpy(dtype=bool, na_value=False).copy()
if len(keep):
    keep[0] = keep[-1] = True

df[keep].to_csv(sys.stdout, sep=params["sep"], index=False)
