# 0108. scipy loads when a block imports it, from the one Pyodide folder

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (Run 1 defaults), with Claude
- **Spec:** [Python session tools](../superpowers/specs/2026-12-07-python-session-tools-design.md)

## Context

The server's import filters run Pyodide with numpy, pandas and scipy (ADR 0087); the browser had numpy, pandas and matplotlib only, so a filter tried in a note with `find_peaks` failed there. The image carried two Pyodide folders: the web app's (29 MB) and the filters' (34 MB), most of it the same files.

## Decision

The web app's folder gains scipy, listed as a lazy package: the page hands its wheel to the Worker only when a run, or a module `kumbu.use` runs, imports it (the Worker asks with a `package` call; the page answers once per Worker, checked against the build's SHA-256). The filters read the web app's folder through `/app/pyodide`, a link the Dockerfile makes; their own copy goes.

## Why

- Python's first start stays as it was; only those who import scipy load its 14 MB, once per device.
- One engine and one set of packages for blocks and filters, as 0087 wanted, now in one copy: the image is about 20 MB smaller, not 14 MB larger.
- Lost: scipy loaded with Python (simpler, 14 MB more for every first Run); Pyodide's own `loadPackagesFromImports` in the Worker (it fetches, and the Worker can't: the page hands over checked bytes, ADR 0059); a second folder for the filters (two copies to keep in step).

## Consequences

- Another lazy package is one name in `lazyRoots` (`web/scripts/pyodide.mjs`).
- The filters depend on the web build: the image and CI (the filters job) build the web folder and link it.
- An import the Worker can't see (`importlib.import_module("scipy")`) fails as a missing module; an `import scipy` anywhere first loads it.
