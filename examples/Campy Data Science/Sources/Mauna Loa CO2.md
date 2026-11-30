---
type: source
url: https://gml.noaa.gov/webdata/ccgg/trends/co2/co2_annmean_mlo.csv
target: /Campy Data Science/Data/co2-annual.csv
format: csv
---
# Mauna Loa CO₂

The annual mean of carbon dioxide in the air at Mauna Loa, Hawaii, since 1959, in parts per million (ppm): one row per year with `year`, `mean` and `unc` (the uncertainty), below a header of comment lines starting with `#`. NOAA updates the file when a year ends and when it recalibrates, so a new fetch may change earlier years a little; the file's history shows what changed.

Fetched into [Data/co2-annual.csv](/Data/co2-annual.csv), which [The Keeling curve](/Experiments/01%20The%20Keeling%20curve.md) reads.

To fetch it, an agent runs `curl "/Campy Data Science/Sources/Mauna Loa CO2.md"`, after you allowed `gml.noaa.gov` in Settings → "Fetching from the web" and let the agent's app fetch ("May fetch from the web" in Settings → Access). The site needs no key.

Data: Dr. Xin Lan, NOAA Global Monitoring Laboratory ([gml.noaa.gov/ccgg/trends](https://gml.noaa.gov/ccgg/trends/)), and Dr. Ralph Keeling, Scripps Institution of Oceanography ([scrippsco2.ucsd.edu](https://scrippsco2.ucsd.edu/)). Free to use; NOAA asks for this credit.
