# Eidolon core

The client-side data layer of Kumbu²: what a client keeps and does with notes, apart from any user interface. It holds the sync engine and the sealed store; offline mode (0.7.0) adds the local index and the tools over the mirror. It is built to be taken out of Kumbu² as a library (1.0.0), so it keeps to a boundary, described in the offline mode design (`docs/superpowers/specs/2026-11-22-offline-mode-design.md`, §2a).

## What is in it

| Folder | What |
|---|---|
| `src/engine/` | The sync engine: one serial queue per vault, the decision table, conflict copies, the first sync; its ports (`ports.ts`) |
| `src/api/` | The Kumbu² REST client over an injected HTTP function, with a device's API key or a browser session's cookie |
| `src/live/` | The "vault changed" hints over a WebSocket, with backoff and polling |
| `src/host/` | One engine per mirrored vault for a host that holds many vaults (a browser session), keyed by vault id |
| `src/store/` | The sealed store: a browser's offline copy, its key and both wraps, each vault's records as the engine's `LocalFiles` and `StateStore`, contact and purge, the idle lock |
| `src/links/` | Links as the server finds and resolves them, ported from `Kumbu.Core/Links`: wiki and Markdown links, aliases, Obsidian's resolution rules, the API's `LinkView` |
| `src/query/` | Queries offline: a note's typed properties, tags, the Bases expression language, bases and query notes with parameters, ported from `Kumbu.Core/Queries` |
| `src/search/` | Words search as the server's: a note's sections, addresses and snippets (`Kumbu.Core/Search/Chunker.Sections`, `SectionSearch`), its tags (`Kumbu.Core/Tags/TagReader`), and the matcher over notes in memory |
| `src/read/` | Reading the copy offline: a vault's tree from the inventory, notes and attachments, links resolved in the copy, words search across the held vaults, vaults by the name last seen online |

The engine, the client and the hints came from the Obsidian plugin (`kumbu-obsidian`), with their tests. The plugin now vendors them back: `src/engine`, `src/api`, `src/live` and `test/fakes` are copied into it unchanged by its `scripts/vendor-eidolon.mjs`, and its CI checks the copy against the commit its `eidolon-core.json` names. Change them here; the plugin follows when it takes a new commit.

## The boundary

- No React, nothing from `web/`, no Obsidian, no Node modules. Every import is either inside `src/` or a dependency in `package.json`.
- The DOM only through ports: storage, crypto keys, HTTP, the clock and the WebSocket are the host's. `tsconfig.json` gives the code no DOM or Node types; `src/globals.d.ts` declares the few globals every runtime it runs in has (`TextEncoder`, `URL`, `crypto.subtle.digest`, `console`).
- Dependencies under permissive licences only (MIT, BSD, ISC, Apache-2.0 and the like), transitive ones included, so that nothing of anyone else's binds it to a stronger copyleft than its own.

`test/boundary.test.ts` checks the imports and the licences; `pnpm build` checks the types.

## Fetch policy

`EngineOptions.fetchPolicy` lets the host decide which attachments' bytes the engine downloads (`wantBytes(path, size)`, design §6). Without one, every attachment under the limit is downloaded, as in the plugin.

## The sealed store

A copy is one user's mirror in one browser (design §4.7). `MirrorCopies` finds, creates, unlocks (online with the mirror slot's key, offline with the password) and wipes copies; an unlocked `SealedMirror` holds a `VaultMirror` per vault, which is the engine's `LocalFiles` (`files()`), `StateStore` (`stateStore()`), `RemoteApi` wrapper that records the inventory (`inventory()`) and fetch policy (`downloadOrder()`). Its ports (`src/store/ports.ts`, `src/store/crypto.ts`): record storage, WebCrypto, the mirror slot, Web Locks and a channel between tabs; the web app's are in `web/src/offline/`.

## Reading offline

`read/tree.ts` answers what `GET /api/vaults/{vault}/tree` and `GET /api/notes` would, from an unlocked `SealedMirror`, with paths in the host's form (`/<vault name>/<path>`); a path the inventory lists whose text or bytes aren't here yet throws `NotOnDeviceError`. `read/links.ts` resolves a note's links in the copy (`MirrorLinks`), building one resolver per vault again only when a path or a version changed. `read/search.ts` searches every held vault's notes by words (`MirrorSearch`), opening a note's text once per version and keeping it in memory, never stored (ADR 0031): the sections that hold every word of the query or the whole query in a line, title hits first, with the tag and archive rules of `GET /api/search`. `treeOf` and `MirrorSearch` take anything of the shape of `ReadableVault` (`read/held.ts`), so a host with a store of its own can use them without a `SealedMirror`. The web app's `OfflineSource` (`web/src/offline/source.ts`) stands them in for the API while the app is offline (design §4.8).

## Queries

`src/query/` runs the same queries as the server (`docs/superpowers/specs/2026-11-24-queries-data-side-design.md`, with Obsidian's semantics from `2026-11-25-bases-follow-obsidian-design.md`) over the files of the copy: `Properties.read` types a note's frontmatter by its YAML alone, `Query.read` reads a query note or `.base` file, and `run` gives a view's columns and rows, an error in a cell being a value, and warnings beside them. A `QueryNote` is any file of the vault, an attachment or a `.base` file too, with its size and times; a `QueryVault` over the run's files resolves `file()`, `link()`, links and backlinks and draws `random()` once per row. It is a port, not a second design: the cases in `tests/query-conformance` hold it and the C# engine to the same results, and its runner is `test/query.conformance.test.ts`.

A query note with `meaning:` (embeddable properties design, decisions 6 and 8) ranks its rows by how close each note's `summary`, or another property the vault searches by meaning (ADR 0054), is to a text, which needs the vectors and the model only the server has. Offline, `Query.read` still reads `meaning:` (an error in it is `meaning`, as on the server) and `meaningText` gives the text a run would embed (`param-value` when it is blank or longer than 2,000 characters), but `run` fails with `meaning-offline` before it reads any note: an honest error beats a list that silently isn't ranked.

Its work is bounded as the server's is, step for step (spec 2026-11-25 §7, [ADR 0040](../../docs/adr/0040-query-work-is-bounded-and-regexes-are-a-common-subset.md)): 10,000 characters and 64 levels for an expression, 512 levels with its formulas, 1,000,000 in size and steps for one note and expression, 5,000,000 steps and 10,000,000 in size for a run; past them `too-deep` or `too-large`. It has no cancellation: the steps bound a run to a few seconds in a tab. `regexShape.ts` reads a pattern exactly as `Kumbu.Core/Queries/RegexShape.cs` does, so both engines run the same patterns and charge the same steps for them.

Two dependencies, both permissive and pure JavaScript:

- `yaml` (ISC) reads frontmatter, bases and `params:` so that each scalar stays its source text and style, which is what the typing rules need (a quoted `"2026-11-03"` stays text); aliases are resolved under a budget, so an anchor bomb is an error, not a hang.
- `re2js` (MIT) is RE2 in JavaScript: a pattern in a query is anyone's input, and matching must take linear time so that a query note in a shared vault cannot hang a tab ([ADR 0034](../../docs/adr/0034-offline-queries-match-regular-expressions-in-linear-time.md)). The browser's `RegExp` is never used on a query's pattern. Only the subset `regexShape.ts` accepts reaches it; the rest is null.

## The published package

Published to npm as `@second-circuit/eidolon` (ADR 0037): JavaScript with type declarations, ES2022 modules, built by `pnpm package` into `dist/package`. A host imports an entry point, never a file below it:

| Entry point | What |
|---|---|
| `@second-circuit/eidolon/engine` | `SyncEngine`, its options and the ports a host implements; `attachmentKind`, `isMarker`, `versionOf` |
| `@second-circuit/eidolon/api` | `KumbuApi`, the REST client, and its types |
| `@second-circuit/eidolon/live` | The "vault changed" hints |
| `@second-circuit/eidolon/host` | `VaultHost`, one engine per mirrored vault |
| `@second-circuit/eidolon/store` | The sealed store, its ports, the device's choice, the idle lock, the writer |
| `@second-circuit/eidolon/links` | Link resolution, the API's `LinkView`, a file's kind and media type |
| `@second-circuit/eidolon/read` | Reading, links and words search over an unlocked copy |
| `@second-circuit/eidolon/mode` | The offline mode's state machine, shared across tabs |
| `@second-circuit/eidolon/query` | Properties, bases and query notes |

Each is its folder's `index.ts`, which names what is public; the rest is internal and may change in any version. The version is the package's own, semantic and 0.x until a second host runs on it: while it is 0.x, a breaking change raises the minor. Kumbu²'s web app uses the workspace's sources, never the published package.

A release: raise `version` in `package.json` in a pull request, then tag its merge commit `eidolon-vX.Y.Z` and push the tag. `.github/workflows/publish-eidolon.yml` tests, builds and publishes it with npm's trusted publishing and provenance; no token is stored.

## Licence

LGPL-3.0-or-later ([COPYING.LESSER](COPYING.LESSER), with the GPL it builds on in [COPYING](COPYING)): other programs may use the library whatever their own licence, and changes to the library itself stay free. The rest of Kumbu² is AGPL-3.0-or-later. Decided in [ADR 0037](../../docs/adr/0037-eidolon-is-published-from-the-kumbu-repository.md).

## Commands

```sh
pnpm -C packages/eidolon-core test
pnpm -C packages/eidolon-core build
```
