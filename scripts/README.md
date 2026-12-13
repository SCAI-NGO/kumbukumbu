# Scripts

Run them with [uv](https://docs.astral.sh/uv/), which reads each script's dependencies from its header:
`uv run scripts/<script>.py --help`.

- `wikipedia-languages.py` regenerates the list of open Wikipedias in `src/Kumbu.Core/Wikipedia/WikipediaLanguages.cs`
  from Wikimedia's site matrix and prints the codes it added and removed. Run it from a machine of your own: Wikimedia
  answers 429 (too many requests) to the shared addresses of cloud sessions.
