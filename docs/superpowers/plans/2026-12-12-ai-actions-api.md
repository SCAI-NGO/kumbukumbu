# AI actions, block 1: the API between server and web app

Session only; every endpoint answers 404 while the server doesn't offer AI actions (`Kumbu:AiActions:Enabled`). Errors
are the server's usual problem shape (`ApiErrors`) with a plain sentence.

## `GET /api/ai`

```json
{
  "providers": [
    { "id": "anthropic", "name": "Anthropic · Claude", "keyUrl": "https://platform.claude.com/settings/keys",
      "models": [ { "id": "anthropic/claude-haiku-5-5", "name": "Claude Haiku 5.5", "efforts": ["low", "medium", "high"] } ] }
  ],
  "keys": [ { "provider": "anthropic", "last4": "x7Qa" } ],
  "levels":   { "quick": { "model": "anthropic/claude-haiku-5-5", "effort": "low" }, "balanced": { … }, "thorough": { … } },
  "defaults": { "quick": { … }, "balanced": { … }, "thorough": { … } },
  "remembered": { "proofread": "quick", "translate": "thorough" },
  "targets": ["Wiener Dialekt", "English"],
  "glossary": [ { "term": "Kumbu²", "note": "note-taking app" } ]
}
```

- `levels` is what applies (the person's choice, or the default); `defaults` what Reset goes back to.
- `remembered` holds only actions run at least once; the default levels are Proofread quick, Fair copy, Summary and
  Translate balanced.
- `targets`: the person's Translate targets, most recent first, at most 8.

## `PUT /api/ai/keys/{provider}` · `DELETE /api/ai/keys/{provider}`

Body `{ "key": "sk-ant-…" }`: 8 to 512 printable ASCII characters without spaces. The server checks the key with the
provider before saving: 204 saved; 400 malformed or refused by the provider (the sentence says which); 404 unknown
provider; 502 provider unavailable. DELETE: 204.

## `PUT /api/ai/settings`

Body `{ "levels"?: {quick, balanced, thorough}, "glossary"?: [ {term, note} ] }`, each part optional and replaced
whole. A model must be one of the curated ids, an effort one the model takes; at most 300 glossary rows, a term 1 to
100 characters, a note at most 200. 204, or 400.

## `POST /api/ai/run`

Body:

```json
{ "vault": "Work", "path": "Meetings/Lindenhof.md", "version": "…", "action": "proofread",
  "level": "quick", "target": null }
```

- `action`: `proofread`, `fair-copy`, `summary`, `translate` (needs `target`, 1 to 100 characters).
- `level`: `quick`, `balanced` or `thorough`; it becomes the remembered level of the action. A `translate` target is
  recorded as the most recent.
- `version`: the note's version as the web app read it (the `version` of `GET /api/notes/…`). The server reads the note
  at that version and sends only its **body** (frontmatter stripped).

Refused before streaming: 400 (bad body), 403 (Not for AI), 404 (no such
note), 409 (`version` is no longer the note's: "The note changed meanwhile"; or no key: "Add your Claude key in
Settings › External › LLM first."), 413 (body over 400,000 characters), 429 (2 running for this person, or 20 on the
server).

Then `200 application/x-ndjson`, one JSON object a line:

| Frame | Meaning |
|---|---|
| `{"t":"start","level":"quick","model":"Claude Haiku 5.5","effort":"low","mode":"replace"}` | first, always |
| `{"t":"thinking","n":…}` | the model is thinking: `n` characters of reasoning so far (sent when thinking starts, then at most once a second) |
| `{"t":"text","d":"…"}` | text to append |
| `{"t":"done","stop":"end_turn","in":1234,"out":567}` | finished; `stop` is `end_turn`, `max_tokens` (cut short) or `refusal` |
| `{"t":"error","kind":"key"}` | ended by an error: `key` (refused key), `rate` (rate limit), `too-long`, `unavailable`, `timeout` (the upstream silent for 90 s) |

Closing the response (abort) cancels the run on the server.

Modes: `replace` (Proofread, Fair copy), `insert` (Summary), `new` (Translate). The web app composes Accept itself:
`replace` = the note's own frontmatter + the result; `insert` = frontmatter + result + `\n\n---\n\n` + body; `new` = a
note `<name> (<target>)` beside the original, numbered if taken, with `lang: <code>` in its frontmatter where the
target is one of the UI languages, written with the run's start version as base for the first two.

## Custom prompts (pull request 2)

- `GET /api/ai` also gives `recentPrompts`: the paths of the saved prompts run last, most recent first (the menu shows 3).
- `GET /api/ai/prompts?vault=Work`: the saved prompts of the caller's own vaults, `vault` first:
  `[{ "path": "/Work/Prompts/Minutes.md", "name": "Minutes", "text": "…", "mode": "show", "level": "quick", "version": "…", "problem": null }]`.
  A prompt with a `problem` is listed greyed out with it as tooltip.
- `POST /api/ai/run` with `"action": "prompt"` and `"prompt": { "path": "/Work/Prompts/Minutes.md" }` runs a saved prompt (only
  from `Prompts/` of one's own vaults), its level remembered under `prompt:<path>`; `"prompt": { "text": "…", "mode": "show" }`
  runs an unsaved one once. The `start` frame then carries `name`, the prompt's name (Custom prompt for an unsaved one), for
  a `new` note's suffix.
- `PUT /api/ai/settings` takes `forget: ["prompt:/Work/Prompts/Minutes.md"]`: Save does that, so the saved level counts again.
- Saving, copying and deleting prompts are ordinary note writes and moves to the trash through the note API.

`GET /api/ai/glossary?vault=` lists the notes the vault's glossary and fixed translations come from, for the studio's Glossary tab: `[{path, kind, count, problem, targets, rows}]`, `kind` `glossary` or `translations`, `count` the terms or rows it gave, `problem` why it gave none, `targets` the translation columns (empty for a glossary), `rows` each the term, then the note or one entry per target (null where empty). 404 for a vault the session doesn't open.

## More AI providers (pull request 3, structure only)

`GET /api/ai` changes shape: `upstreams` (what the server offers: `id`, `name`, `keyUrl`), `connected` (the person's, in their order: `id`, `on`, `last4`, `problem` of `key` or `unavailable`), `models` (every model the switched-on upstreams offer: `id`, `name`, `creator`, `upstream`, `efforts`, `scores`), `pins` (per level `{model, effort}`; a level missing is Auto), `resolved` (per level `{model, name, upstream, upstreamName, effort, pinned, reason}`; `reason` alone when nothing resolves), `adultMode`, then `remembered`, `targets`, `glossary` and `recentPrompts` as before. `keys`, `levels` and `defaults` are gone.

`PUT /api/ai/settings` takes `pins` (replaced whole; a level left out is Auto), `upstreams` (`[{id, on}]`, every connected upstream once, in the new order), `glossary` and `forget`. A pin's model is a canonical id (`maker/model`); one the registry doesn't know is accepted and resolves only while an upstream offers it.

`GET /api/ai/vaults/{vault}` answers `{adult, canMarkAdult, overrides, resolved}`; `PUT` takes `adult` (the owner only; 403 with adult mode off) and/or `overrides` (per level `{auto: true}` or `{pin: {model, effort}}`, replaced whole; a level left out inherits the base configuration). Overrides are the caller's own, kept in their sealed state by vault id.

A run resolves its level the same way; with nothing allowed it answers 409 with the reason. The `start` frame adds `upstream`, the upstream's name.

Upstream modes (ADR 0187): `upstreams[]` adds `shared` (the operator's key serves everyone); an upstream `Off` is not listed and `PUT /api/ai/keys/{id}` answers 404 for it. `connected[].last4` is null where only the shared key serves the person. `PUT /api/ai/settings`'s `upstreams` lists every connected upstream, shared ones included. Removing one's own key from a shared upstream keeps its place and switch.
