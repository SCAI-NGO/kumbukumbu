# 0053. A query runs where its vault's data is

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decided by:** Chris (the UX session of 2026-11-29, X1); Claude (what the copy must carry, from the check against the code)
- **Spec:** [Queries in the web app: UX decisions](../superpowers/specs/2026-11-29-queries-ui-design.md), X1 and §0 items 3–4

## Context

Queries have two engines held to one set of cases: C# on the server, TypeScript in the Eidolon core for the offline mode. The web app must choose one for each run, and the choice shapes the UI: whether a run can be stopped, how long "Running…" lasts, what a vault not kept on the device does. The device's copy follows the server by sync, so it can lag by seconds (up to two minutes while it polls), and today it lacks `.obsidian/types.json` and each file's real times.

## Decision

A vault kept on this device is queried in the tab, in a disposable Web Worker, online and offline alike. The server runs a query for a vault not kept here (discreet vaults among them) and for every query with `meaning:`. Both paths can be stopped. The vault's files stay outside the Worker, in the page beside the unsealed copy, and reach a new Worker once and their changes after. Until the copy carries `types.json` and the files' times, and while its first download is incomplete, an online run goes to the server.

## Why

- One behaviour whatever the network: offline is no special case, and a person never learns two kinds of result.
- No round trip and no server load for the common case; the server works where only it holds the data or the model.
- A Worker can be terminated, so a run at the bound (4–5 s in a tab) never freezes the page, and Stop exists in the tab too.
- The mirror key never enters the Worker, and a stop costs one transfer, not a re-read of the sealed store.

Lost: the server always (no stop offline, offline a special case, every keystroke of a form a request); the tab only for offline (two behaviours online and offline); the Worker reading the sealed store itself (the key in a second context, a rebuild per stop).

## Consequences

- The version list gains each file's creation and last-write time, and the copy keeps `.obsidian/types.json`; both additive, so the Obsidian plugin's vendored engine keeps working.
- A result from the tab says "as of" when the copy is behind; the router must know whether a vault's copy is caught up.
- A REST endpoint for runs on the server is needed besides `sh`, with the same result shape as the Eidolon engine's.

## Correction (2026-11-30)

Three sentences said more than the code did, as the 0.8.0 security review found. The decision stands.

- **"Until the copy carries `types.json` and the files' times":** what the tab checks (`queryReady`, `packages/eidolon-core/src/read/queries.ts`) is that every note's text is in the copy and that `types.json`, where the vault has one, is too. The files' times are not part of the check; a run in the tab reads the times the copy has.
- **"Both paths can be stopped":** a run stops between notes. The work on one note is bounded by its steps and size, not stopped midway.
- **"4–5 s in a tab":** some text functions (`title`, `reverse`, `split`) cost more than the step they counted, so a run at the bound took 9 to 18 s in a tab. They now count their cost (#468), which brings such a run nearer the figure. The page stays responsive and Stop works either way.
