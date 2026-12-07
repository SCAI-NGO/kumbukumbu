"""
---
type: filter
description: >
  Keeps the rows whose value lies outside a range, with some rows of context around each, and drops what stays
  inside. Use it when you know the normal range: a machine that runs between 685 and 695 °C keeps only its
  excursions, such as an outage.
params:
  column: { type: text, required: true, description: "The column of values" }
  low: { type: number, required: true, description: "The lowest normal value" }
  high: { type: number, required: true, description: "The highest normal value" }
  around: { type: number, default: 0, min: 0, description: "Rows of context kept before and after each row outside" }
  sep: { type: text, default: ",", description: "The CSV's separator" }
input: csv
output: csv
---
A value equal to low or high is inside. The first and the last row are always kept, so a chart of the result
spans the whole time. Built into Kumbu²; copy it into your vault to change it.
"""
import sys

import pandas as pd

df = pd.read_csv(sys.stdin, sep=params["sep"])
values = pd.to_numeric(df[params["column"]], errors="coerce")
outside = (values < params["low"]) | (values > params["high"])
around = int(params["around"])
if around > 0:
    outside = outside.astype(int).rolling(2 * around + 1, center=True, min_periods=1).max().astype(bool)
if len(df):
    outside.iloc[0] = True
    outside.iloc[-1] = True

df[outside.to_numpy()].to_csv(sys.stdout, sep=params["sep"], index=False)
