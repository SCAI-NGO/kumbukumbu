"""
---
type: filter
description: >
  Makes one row per interval of time (a minute, an hour, a day) from many, each numeric column summarised by
  its mean, minimum, maximum, first or last value. Use it when the series is denser than you need, for daily
  maxima or hourly means.
params:
  time: { type: text, required: true, description: "The column of times" }
  every: { type: text, required: true, description: "The interval, as pandas writes it: 1min, 15min, 1h, 1D, 1W" }
  how: { type: text, default: mean, options: [mean, min, max, first, last], description: "How each numeric column is summarised" }
  sep: { type: text, default: ",", description: "The CSV's separator" }
input: csv
output: csv
---
Columns that aren't numbers are left out, and so are intervals without rows. The time column comes first,
each row at the start of its interval. Built into Kumbu²; copy it into your vault to change it.
"""
import sys

import pandas as pd

df = pd.read_csv(sys.stdin, sep=params["sep"])
time = params["time"]
df[time] = pd.to_datetime(df[time])
numeric = df.drop(columns=[time]).apply(pd.to_numeric, errors="coerce").dropna(axis=1, how="all")
numeric.index = df[time]
result = numeric.resample(params["every"]).agg(params["how"]).dropna(how="all")
result.reset_index().to_csv(sys.stdout, sep=params["sep"], index=False)
