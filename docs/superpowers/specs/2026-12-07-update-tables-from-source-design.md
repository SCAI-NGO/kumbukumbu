# Update a table from its source

- **Date:** 2026-12-07
- **Decided by:** the maintainer, with Claude (thread "Add 'Update from source' for tables"; the 1.1.0 wish list, pulled into 1.0.0)
- **ADR:** [0086](../../adr/0086-a-table-names-its-source-in-its-settings.md)
- **Builds on:** named sources and curl (`2026-11-30-named-sources-and-curl-design.md`, ADR 0060), fetching out of preview (`2026-12-07-curl-out-of-preview-design.md`), table settings (ADR 0052), table formulas (ADR 0058, 0077)

## 1. Scope

A table in a note can be fed from the web: it names a **named source**, and **Update from source** fetches it again and puts the rows into the table, with the table's formats, formulas, summaries and chart kept. It closes the loop of the named sources spec's chain (source → table → Python → chart) for people, not only for agents.

In: the source in the table's settings; Update from source in Read mode and in the table editor; picking or making a source for a table (the toolbar's **Table from the web** and the table editor's **From a source…**); CSV, TSV and JSON records as what a source may bring.

Out: OAuth for sites (1.2.0); refreshing by itself on a schedule; **import filters** (Python between the fetch and the table, a later release), for which §6 leaves the seam; fetching from the browser (the server stays the proxy).

## 2. Decisions and their reasons

| # | Decision | Reason |
|---|---|---|
| 1 | **A table names a named source, never a URL** (Chris, 2026-12-07, decision card). | One rule over exceptions: what a source may fetch, the confirmation of a source another member wrote (audit 0.8.0, D5), the parameters, the fetch log and the error that leads to the fix are the named sources'; a URL in a table would be a second way to fetch that needs all of them again. Agents run the same source with `curl`. |
| 2 | **The source goes into the table's settings comment** as a `source` section: `note`, the source note's path in the table's vault (as a link is written), and the table's own parameter values. | ADR 0052: the comment is the table's settings, travels with it, is plain Markdown, and every editor keeps sections it doesn't know. A note's front matter can't tell two tables apart. |
| 3 | **Update replaces the rows**; the columns become the source's, followed by the table's formula columns the source doesn't bring, in their order; formats, formulas, summaries and the chart stay, by column name; formula values are computed again before the write. | The source is the truth for the data, the table for how it is shown and computed: the same split as ADR 0052's raw values and formats. Names, not positions, as formulas name columns. |
| 4 | **One write of the note at the version shown**, as every write of Read mode (Keep output, task toggles); bytes that make the same table write nothing and say "Already up to date". | History is the audit log: each update that changed data is one version, which `diff` shows. A note changed meanwhile is never written over. |
| 5 | **The button says what is missing and links to the fix**: no site for the host → "Allow <host>" to the settings' form, filled in; a source another member changed → "Look at this source first" to its confirmation; a source with problems → the problem and the note. Never hidden for want of a permission. | The error is the way in (ADR 0060's signature pattern): the person meets the setting when they need it, and confirms; least privilege stays. |
| 6 | **The person's session confirms a source another member wrote too**, before Update runs it. | The session skips that check for agents' sake today (an agent can't reach the confirmation; a person's console has no curl). A table's button is a person running another member's URL with her keys: the same case as D5, so the same rule. |
| 7 | **Hover shows the URL** the update fetches (placeholders bound), and beside the button the host in words. | Chris's wish (hover), and a host in words for keyboard and touch, where there is no hover. The URL is read by the server, as the fetch reads it, so the page never shows its own reading. |
| 8 | **The fetch asks for the version of the source it showed**; a source changed since is refused (409), and the button shows the new one. | What the person saw is what runs, as the confirmation (D5) does it. |
| 9 | **CSV, TSV and JSON records**; the source's `format` decides where it says, else the content type, else the bytes (JSON when they start with `[`). JSON: an array of flat objects, the keys of the first object the columns (later keys appended), values as their text; anything else is refused with what it is. | The data agents fetch is mostly Grafana's CSV and APIs' JSON records; nested JSON needs a filter (§6) or Python. |
| 10 | **A table holds at most 10,000 cells and the note 1 MiB** (the table editor's limits); a source that brings more is refused with the sizes and the advice to narrow it. | A table is something read and edited by hand. Thinning 100,000 sensor rows is the import filters' work (§6). |
| 11 | **New source from a URL** writes a source note in the vault's `/Sources/` folder (`type: source`, `url`, `format` where known), then the table names it. | Campy: the source is a note the person and agents see, `curl ls` lists, `curl inspect` explains. One folder per vault, which `curl ls` and the picker find. |
| 12 | Only where the server fetches at all (`KUMBU_CURL`), online, and where the person may write the note. | As the settings section (named sources spec §6.1); offline there is no proxy. |

## 3. The table's settings

```markdown
<!-- kumbu:table
source:
  note: /Sources/heating.md
  from: now-30d
formats:
  Temperature: number:1
-->
| Time | Temperature |
| --- | --- |
```

- `note`: the source note's path inside the table's vault, from `/` (as links are written, `/Sources/heating.md`); a path with a vault name or `..` is a problem.
- Every other entry is a parameter value, by the parameter's name, as `curl <source> --param from=now-30d` gives it; what isn't given takes the source's default. A parameter named `note` can't be given here (said in the help, rare).
- Moving the source note doesn't rewrite the path (links are rewritten, this comment isn't); the button then says the source is missing and links to the note's folder. Accepted for now: a lasting rename is rare, and rewriting comments on move is a feature of its own.

## 4. The server

- `GET /api/account/fetch-sources?path=…&param=name=value…` (the confirmation's view) also answers `bound`, the URL with the parameters bound (null when they don't bind, the reason in `problems`).
- `GET /api/account/fetch-sources/list?vault=<vault>`: the vault's named sources as `curl ls` lists them (path, host, problems), for the picker.
- `POST /api/account/fetch-sources/fetch` `{ path, version, params: ["name=value"] }`: the source's body, for the person's session only (as the rest of `/api/account`), with `KUMBU_CURL` on. In order: the source exists and is a source (404, 400); its version is `version` (409); one another user last wrote is confirmed (409 with the confirmation's link); the parameters bind (400); then the fetch, as `curl` makes it: the person's sites and keys, logged in the source's vault with the source's path, no target. A refusal answers the fetcher's sentence (403 not allowed, 429 rate limited, 502 unreachable, timeout or too large); a status other than 2xx answers 502 "The site answered 404 Not Found", without the body. A 2xx answers the bytes as `application/octet-stream`, the site's content type in `Kumbu-Content-Type`.
- Nothing of the body is logged or kept on the server; the browser turns it into the table.

## 5. The web app

### 5.1 Read mode

A table with a `source` section has, right below it, a line: **[↻ Update from source]** `from grafana.example.com`, the button's title the bound URL. Pressed: "Updating…", then "Updated: 120 rows" or "Already up to date", or the refusal's sentence; the link of §2 #5 where something is missing. The line is the table's, one per table.

### 5.2 The table editor

- **From a source…** beside From CSV…: a dialog with the vault's named sources (path and host, a filter, those in the note's folder first) and **New source from a URL** (name and https URL). Picking one fetches it and fills the grid; the table then names it. A table that names one shows it in the dialog, with **Stop updating from it**, which takes the section out.
- Where the table names a source, **Update from source** in the editor's bar does what Read mode's does, into the grid (one step of Undo); Done writes it.

### 5.3 The toolbar

**Table from the web** in the editor toolbar's Insert group (only where the server fetches): opens the table editor for a new table with From a source… open.

### 5.4 Words and accessibility

Every string is keyed in `web/src/i18n/locales/{en,de,fr,ja}`. The button is a real button; its URL also in the line's description for screen readers; the status is a live region; sizes in rem.

## 6. The seam for import filters

The browser's `rowsFromBody(bytes, format, contentType)` turns a body into rows; the server's fetch endpoint hands the body through untouched. An import filter will run on the server between the fetch and the answer (the agent's `curl` fetches there too), named in the source note, so neither the table's settings nor `rowsFromBody` change.

## 7. Tests (written first)

- **xUnit, Server:** the fetch endpoint: session only, switched off is 404, a version since changed is 409, a source another member wrote needs the confirmation (409 with its link) and runs once confirmed, unknown parameters are 400, a refusal passes the fetcher's sentence, the fetch is logged in the source's vault with no target; `bound` in the view; the list.
- **Vitest:** the `source` section read and written (other sections kept); `rowsFromBody` (CSV, TSV, JSON records, refusals, limits); the update of a table (columns from the source, formula columns kept and computed, formats kept, unchanged says so); Read mode's line (states and links, one write at the version, conflict); the picker (list, new source, stop); the toolbar button only with curl on.

## 8. Left to the builder

The exact words, the icons, the order inside the dialog.
