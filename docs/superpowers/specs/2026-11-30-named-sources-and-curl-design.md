# Named sources and `sh curl` (preview)

- **Date:** 2026-11-30
- **Decided by:** Chris, with Claude (thread "Add named sources and sh curl"; brief: the Kumbu² note *Named sources and sh curl 2026-11-30*)
- **ADR:** [0060](../../adr/0060-the-server-fetches-only-from-sites-a-person-allowed.md)
- **Status:** preview for 0.8.0, no stability promise; **must go through the pre-release security audit** (§8.6)

## 1. Scope

Agents pull data (CSV, JSON, Grafana exports, API answers) into the vault **without the data passing through the model**: exact, no tokens, nothing summarised on the way. It is the first link of source → file in the vault → table → Python preview (ADR 0059) → chart, with the model only orchestrating.

In: an `sh curl` command; sites a person allows, each optionally with a key or token sent as headers (modelled on Claude Code on the web's "Network secrets"); named sources as notes, with parameters; a fetch log per vault for audit; the settings section and the vault's fetch log in the web app.

Out (for now): methods other than GET, request bodies, headers or credentials from the agent, OAuth (1.0.0, Chris 2026-11-30), refresh intervals (2.x), fetching from the browser, fetching while nobody is signed in.

## 2. Decisions and their reasons

| # | Decision | Reason |
|---|---|---|
| 1 | **Keys and allowed sites belong to a person**, never to a vault. A named source in a shared vault runs with the allowed sites and keys of the person whose agent runs it. | Chris: "unbedingt pro User, das ist auch wegen Audits wichtig". Every fetch is attributable to one person and the key they chose; nobody spends another person's quota. |
| 2 | **The server reaches only sites the person entered by hand** in the settings ("Sites your agents may fetch from"), each with or without a key. Named sources are a convenience (a name for a URL), never a permission. | Least privilege (Chris: "alles andere wäre von uns wirklich unverantwortlich"). Agents write notes, so a source note is no boundary: an agent after a prompt injection could write one pointing at `evil.com` and send vault content there in a query string. Only something a human sets in the UI is a boundary. |
| 3 | **`KUMBU_CURL` (default `false`)** switches the feature on for the server; **`KUMBU_CURL_ANY_HOST` (default `false`)** lets a person additionally allow "any public site" for themselves. | A preview on a multi-tenant server is off until the admin wants it; any-host is the operator's explicit choice. |
| 4 | **The error is the way in** (signature UX pattern from now on, Chris 2026-11-30). A fetch from a site not allowed answers with the host and a link to the settings form, pre-filled; the person only confirms. | Least privilege without friction: the person meets the settings exactly when they need them. |
| 5 | **Fetch log in the database**, not as a note; kept 90 days; owner and maintainers of a vault see all its entries, a member their own; everyone sees where their own keys were used. A deleted account's entries are kept with the person **redacted** ("deleted user"). | 100 fetches a day would flood a note's history, and a member can edit or delete a note: an audit log must not be changeable. Chris's case: "wer zum Teufel ruft jeden Tag 100× die Daten von dem Gerät in der Halle ab?" GDPR (Chris): a deleted person is redacted, the counts stay true. The one deliberate exception to "note first". |
| 6 | **The full Claude Code model for keys:** several headers per site, each name / prefix / value (`Authorization` / `Bearer` / …, or `xi-api-key` with an empty prefix). The form shows a single token sent as Bearer; "Change how it's sent" opens the rest. | Chris: "nicht nur Bearer, sondern das volle Programm mit custom headers – bei ElevenLabs war ich schon einmal sehr froh". |
| 7 | **Named sources have parameters in the preview**, with the queries' `params:` schema (ADR 0026). | Chris overruled cutting them: two users have Grafana as their first source and need `from`/`to` at once. |
| 8 | Keys go **in headers only**, never in a URL. | As in Claude Code; a URL ends up in logs, histories and the model's context. |
| 9 | Content types are **sniffed and recorded, never refused**. | Garbage in, garbage out (the prosumer stance in the brief); the log says what came. |
| 10 | Wording in the app speaks of the wish: section **"Fetching from the web"**, list **"Sites your agents may fetch from"**, field **"Key or token (optional)"**; "secret" only in help text. | UX review #2 (Chris: "ja, das passt"); Claude Code's words are for developers. |
| 11 | **The server is the proxy** (Claude Code's model): the sites are sealed under a server key kept outside the database; any session or app of the person that **may fetch** uses them. "May fetch from the web" is a plain per-app permission, off by default, switchable at any time. | Chris (2026-11-30): "so wie Claude Code das macht, Kumbu²-Server als Proxy"; no app has to connect again. Agents' credentials never hold the user key, so per-app key slots would need every app reconnected. The price (an operator with database and key can read the keys) is stated in the docs and release notes, and **1.0.0 moves to per-app slots under the user key** (Chris: "wir kommunizieren es klar … und auch, dass wir das in 1.0.0 dann ändern werden"). |

## 3. Allowed sites

### 3.1 What a site is

A site is an entry on the person's account:

- **Hosts** (one or more): `grafana.example.com`, or `*.example.com` for every subdomain at any depth (not `example.com` itself). Lower case, IDN as punycode, no IP literals, no `*` alone, no wildcard in the middle. Optionally `host:port`; without one, 443.
- **Path prefixes** (optional): `/api/v1/`. A URL matches only below one of them; none means the whole host.
- **Headers** (optional, at most 8): name, prefix, value. Name an RFC 9110 token, not one of `Host`, `Connection`, `Content-Length`, `Transfer-Encoding`, `TE`, `Upgrade`, `Proxy-*`, `Cookie`; prefix and value printable ASCII without CR/LF, value at most 4 KB. Sent as `Name: prefix value` (one space between, none when the prefix is empty).
- A **label** (optional, the person's words) and the time it was added.

A URL's site is the matching entry with the most specific host (exact before wildcard, then longer suffix), then the longest path prefix. Only that site's headers are sent.

### 3.2 How it is kept

The server is the proxy, as in Claude Code on the web: it holds the keys and injects them; no client or agent ever gets them.

- The sites of a person (hosts, prefixes, labels, headers) are one document on the user document, **sealed under the server's curl key** (AES-256-GCM, associated data `fetch-sites:{userId}`, key derived per user with HKDF, label `kumbu/v1/fetch-sites`). Which services someone uses is theirs too, so hosts are sealed as well.
- **The curl key is not in MongoDB.** It comes from `KUMBU_CURL_KEY` (base64, 32 bytes) or the file `KUMBU_CURL_KEY_FILE` (a Docker secret); with neither, the server makes one on its first start with `KUMBU_CURL` on, in its data volume (`/data/curl.key`, mode 0600), and logs that it did. A dump of the database alone opens no key. A missing or changed key leaves the sites unopenable: the settings say "Your saved sites can't be opened on this server any more; add them again", and nothing is fetched with them.
- Any session or app of the person may use them, **if that app may fetch** (§3.4); nobody needs to connect again.
- **Write-only:** a header's value is never returned, logged or shown again; the API returns its name, prefix and last four characters. Changing a value replaces it; removing a site removes it.
- Gone with the account.
- **What this trades, said in the docs and the 0.8.0 release notes (Chris, 2026-11-30):** whoever has the database *and* the curl key (the operator, or a backup holding both) can read every person's keys, also of people who are never signed in, which isn't so for vault content. The protection is the host binding, write-only and the fetch log. **1.0.0 changes this** to a fetch key with slots under the user key and per app, so the keys are unreadable at rest without a person's credential (ADR 0060, "Future"); the preview's sites are then sealed again at the person's next sign-in, and apps connect once more.

### 3.3 "Any public site"

Only where `KUMBU_CURL_ANY_HOST` is on: a switch in the person's section, off by default, "Let my agents fetch from any public site (without a key)". Sites with keys still match as above; other public hosts are fetched without headers.

### 3.4 "May fetch from the web"

A permission per API key and connection, **off by default**, beside its rights in Settings → Access (and on the consent page when an app connects), switchable at any time without connecting again: a server-enforced flag on the credential's record, not a key. Never for a WebDAV share or an Obsidian device. A person's own session may always fetch. An app without it gets "This app may not fetch from the web. Allow it: <link to its row in Access>" (§2 #4).

## 4. Named sources

A note with `type: source` in its frontmatter, prose that is its documentation (as a query note's, ADR 0026):

```yaml
---
type: source
url: https://grafana.example.com/api/ds/query?from={from}&to={to}&panel=heating
target: /Data/heating.csv        # optional: where `curl <source>` writes
format: csv                      # optional hint: csv, json, text; shown, never enforced
params:
  from: { type: text, default: now-7d, description: "Start, in Grafana's syntax" }
  to:   { type: text, default: now }
---
```

- **Placeholders** `{name}` may stand only as a whole query value or a whole path segment; never in the scheme, host, port, user info or a query key. Every parameter used must be declared and every declared one used. Values are checked against their type as for queries (`--param from=now-30d`, a value is only a value) and inserted with `Uri.EscapeDataString`, so `/`, `?`, `#`, `@` or `%` in a value can never change host, path or query. `curl inspect` shows problems; a run with problems is refused.
- A source is named by its path or by the file name of exactly one listed source, ignoring case, as queries are.
- The URL must be `https`. Whether its host is reachable is decided at the fetch by the **runner's** allowed sites (§2 #1, #2), so the same note works for one member and points another to the settings.

## 5. `sh curl`

```
curl ls [path]                                     named sources below a path: name, host, target, parameters
curl inspect <source>                              the note's prose, URL with placeholders, parameters,
                                                   the site it matches for you and how it is sent (values masked),
                                                   problems, the last fetch you can see
curl <source|url> [--param n=v]... [-o <path>]     fetch
curl log [vault] [--source S] [--since 1d] [--list]  the fetch log (§7)
```

- **Where the bytes go:** with `-o <path>`, or alone with a source that has a `target`, into that attachment; **nothing of the body reaches the model**, only one line: path, status, size, content type, version. In a pipeline (`curl … | csv`, `| head -20`) or alone without a target, the body is the command's output, through the model: for small, text data; a body that isn't UTF-8 text is refused there ("binary data; use -o"). In a pipeline nothing is written. `-o -` forces output.
- **The target:** an attachment path in a vault where the caller may write; never a note (`.md`) and never into a skill's folder (`SkillPaths.IsInSkillFolder`), its scripts included: remote content must not become a note or a skill an agent then follows. Written with upload semantics through `AttachmentWriter`: each fetch that brings other bytes is a new version, so `history` and `diff` show how the data changed; the version names the credential as every write does, and the fetch log (§7) says which source and status (attachment versions carry no message, and this adds none). Counts against the quota as an upload does.
- **Only 2xx is written.** Another status is an error with the status line and at most 500 characters of the body as text (never written, so a key the API echoes back stays out of the vault).
- **The error is the way in:** a host not allowed answers `curl: grafana.example.com isn't among the sites you let your agents fetch from. Allow it: <link>` with the deep link of §6.2; when the switch is off: `curl is switched off on this server`.
- A fetch of identical bytes writes no new version (as an upload of the same bytes) and says "unchanged". The target is overwritten at its current version; a conflict with another write is retried once, then reported. The file name decides the format as for an upload (`AttachmentFormat`): bytes that don't fit `.pdf` or `.png` are refused there, whatever the server's content type said.
- Registered in `Shell` with the other writing commands, behind a port (`IFetcher` in `Kumbu.Core`, implemented in the server), so `Kumbu.Core` has no network. On a checkpoint's reader it is refused by name, as `calendar set` is.
- Help (`help curl`) says what it is for, that it is a preview, that sites are allowed only by the person in the settings, and that `-o` keeps data out of the model.

## 6. The web app

### 6.1 Settings → "Fetching from the web" (`/settings/fetching`)

Shown only where `KUMBU_CURL` is on; marked as a preview with a request for feedback (UX #7).

```
Fetching from the web                                         Preview · Tell us what you use it for
Your agents can fetch data into your vaults with curl, from the sites you list here and no others.

Sites your agents may fetch from                                                        [Add a site]
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ grafana.example.com  /api/                       Key: Authorization Bearer …3f2a                 │
│ 112 fetches in the last 7 days, last by Claude Code in /Work · Fetch log                [Edit]   │
│ *.data.gv.at                                     No key                                          │
│ Matches a.data.gv.at and b.c.data.gv.at, not data.gv.at                                [Edit]   │
└─────────────────────────────────────────────────────────────────────────────────────────────────┘
[ ] Let my agents fetch from any public site (without a key)        ← only with KUMBU_CURL_ANY_HOST
```

- **Add / Edit** form: Hosts (one per line), Path prefixes (optional), Label (optional), "Key or token (optional)" as one password field sent as `Authorization: Bearer …`; "Change how it's sent" opens the header list (name, prefix, value; add, remove). Below: "Resolved example" — `curl -H "Authorization: Bearer ••••3f2a" https://grafana.example.com/api/…` with values masked (UX #3). A saved value shows as `…3f2a` with "Replace"; never the value.
- Under each wildcard host, what it matches (UX #6).
- **Usage line** per site (UX #4): fetches in the last 7 days, the last one's app and vault, linked to that vault's fetch log where the person may see it.
- Remove asks once ("Agents can no longer fetch from grafana.example.com; named sources that use it point to this page again").

### 6.2 The deep link

`/settings/fetching?add=<host>&path=<prefix>` opens the form with the host (and the URL's first path segment as a suggested prefix, editable, only where the path goes on below it: a prefix `/fixed.csv/` would never match `/fixed.csv`, and the saved suggestion must let the refused fetch run) filled in, and nothing saved until the person presses Save. The app validates the parameters as the server does and ignores ones that don't parse. No key can be passed in a link.

### 6.3 Vault ⋯ → "Fetch log…"

A window with the vault's entries as `curl log` gives them: a summary (fetches per person, app and source over 1, 7 or 90 days) and the list (time, person, app, source or host and path, status, size, target). Owner and maintainers see everyone's, members their own (§7). Accessible as the other windows: a real table with headers, the period as a radio group.

### 6.4 Accessibility (acceptance criterion)

Forms with labels and described errors; the header list operable by keyboard; the usage line and masked values read sensibly by a screen reader ("key ending in 3 f 2 a").

## 7. The fetch log

- A collection `fetches`, one entry per fetch tried (refusals included): `vaultId` (the source's vault, else the target's; none for an ad-hoc URL to the output), `userId`, the credential (`WriterRef`, shown as the app's name, as in the connected apps), the site's id (or none), time, status (HTTP status or the refusal's reason: `not_allowed`, `not_public`, `too_large`, `timeout`, `redirects`, `rate_limited`, …), bytes, duration. In the clear, so counting and redaction need no key. Sealed under the vault key (or the curl key, per user, for an entry without vault): the source's path, host and path of the URL **without the query string** (it may hold data), the target, declared and sniffed content type.
- A TTL index removes entries after 90 days.
- **Who sees what:** `curl log` and the window show a vault's entries to its owner and maintainers, and a member only theirs; the settings' usage line counts a person's own entries per site over every vault.
- **Account deletion:** in the transaction of `Accounts/Deletion.cs`, the person's entries get `userId` and the credential removed and `redacted: true`; they show as "deleted user". A deleted vault's entries go with it.
- `curl log` prints the summary by default (`count  person  app  source  last`), `--list` the entries, newest first, at most 200.

## 8. Security

### 8.1 Where the server may connect

- **HTTPS only**, GET only, port as allowed (§3.1).
- Every connection through `Net/PublicAddresses.cs`' `ConnectCallback`: the server resolves the host itself, tries the resolved addresses in order and refuses every one that isn't public unicast (loopback, private, link-local incl. `169.254.169.254`, CGNAT, ULA, the IPv4-in-IPv6 forms, documentation and reserved ranges), and connects to the address it checked, so a DNS answer can't change between check and connection (rebinding). Compose service names resolve to private addresses and are refused by the same rule. No proxy (`UseProxy = false`), no cookies.
- Own `HttpClient` (named `curl`), `AllowAutoRedirect = false`.

### 8.2 Redirects

At most 5, followed by hand. **Each hop is a new request to its URL**: https, allowed for the runner (§3), public address, and sent the headers of *its own* matching site only. So a key never goes to a host outside its site, whatever the redirect chain. A hop that fails a check ends the fetch (`redirects`), logged.

### 8.3 Limits

- Body at most **15 MB** after decompression (gzip, br, deflate accepted; counted while streaming, aborted beyond: no zip bombs); **30 s** in all; headers at most 64 KB.
- **Per person: 120 fetches an hour, 2 at once; per server: 16 at once** (`Kumbu:Curl:PerHour`, `:PerUser`, `:Server`). Beyond: `rate_limited`, logged. 2, not the first 4: with 4, four accounts held all 16 server slots (0.8.0 audit, L8-14).
- A pipeline's output is capped as every command's (`OutputLimit`).

### 8.4 What the agent controls

Only the URL (or source and parameter values) and the target. No headers, method, body or credentials. A URL with user info is refused; a header value never appears in a command's output, an error, the log or the server's own log (the request is logged as host, status and size).

### 8.5 What remains, said honestly (for `security-architecture.md`)

- A person's agent can send vault content to a site that person allowed, in a URL: allowing a site trusts it with what an agent might put into a URL. The settings say so.
- With "any public site" on, that holds for every public host: the switch's text says so.
- The operator, with the database and the curl key, can read every person's keys (§3.2); fixed in 1.0.0.
- A site that echoes request headers in a 2xx body puts the key into the vault (or the output). That is the site's doing and the reason for header-only keys and the 500-character error excerpt; the docs name it.

### 8.6 Pre-release security audit

The feature goes on the 0.8.0 checklist's audit list (`/SWE/Kumbu/Internal Roadmap/`): SSRF (address checks, rebinding, redirects, IPv6 forms, decompression), key handling (never in answers, logs, errors, the vault), the placeholder rules (§4), the deep link, the log's visibility and redaction.

## 9. Tests (written first)

- **xUnit, Core:** `curl` parsing and help; source notes (placeholders only in values and segments, undeclared or unused parameters, encoding of `/?#@%`, types); the target rules (`.md`, skills folders, rights); output vs write; refusal on a checkpoint; error texts with the link — all against a fake `IFetcher`.
- **xUnit, Server:** site matching (exact, wildcard depth, apex, ports, prefixes, most specific wins); header validation; sealing under the curl key (from env, file, or made once; a changed key leaves sites unopenable with the settings' message), the per-app permission (off by default, toggled, refused with the link), values never in answers or the log (as `The_key_never_appears_in_answers_or_the_log`); the fetcher against a local TLS test server with `PublicAddresses` swapped for a test resolver: redirects per hop (key dropped, re-checked, limit), private addresses refused after DNS, size and decompression limit, timeout, rate limits; the log (fields, sealing, visibility by role, TTL index, redaction in account deletion); the switches.
- **Vitest:** the settings section (list, form, header disclosure, masked example, wildcard hint, deep link pre-fill and its validation, remove), the fetch log window, accessibility queries by role and label.

## 10. Left to the builder

- Names of types and files beyond those given; the API's routes (`/api/account/fetch-sites`, `/api/vaults/{id}/fetches` suggested).
- The exact text of help and messages, in the tone of the other commands.
- How the test fetcher fakes DNS and TLS.
- Whether the per-hour limit is a sliding or fixed window.
