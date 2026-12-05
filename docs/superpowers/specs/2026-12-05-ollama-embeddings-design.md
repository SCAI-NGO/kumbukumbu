# Embeddings from the operator's Ollama

- **Date:** 2026-12-05
- **Status:** Draft, for the maintainer's review
- **ADR:** [0076](../../adr/0076-embeddings-from-the-operators-ollama.md)

## Intent

People keep asking whether Kumbu² can use good embeddings that run locally. The model we use at TensorX, Qwen3-Embedding, comes straight from Ollama as `qwen3-embedding:0.6b`, `:4b` and `:8b`. An operator who runs Ollama, in the same network or behind a relay such as an Ollama relay, should be able to say with a few environment variables: "embeddings come from my Ollama", and every vault is then embedded there.

**Why:** Ollama is part of the operator's own infrastructure, like the server itself. It stands for "the admin has provided something for everyone", as in a company that runs its own models. Embeddings are so cheap that cost plays no part in the decision.

## What exists

The building blocks are there (README, "External embedding providers"):

- The `openai-compatible` driver (`src/Kumbu.Server/Search/OpenAiCompatibleDriver.cs`) sends `POST {BaseUrl}/embeddings` with a bearer key. Ollama answers this at `/v1/embeddings` and honours `dimensions`. This was checked on 2026-12-05 against Ollama 0.40.21 with `qwen3-embedding:8b`: 1024 values with `dimensions: 1024`, 4096 without.
- `Kumbu:Embeddings:Default` (`KUMBU_EMBEDDINGS_DEFAULT`) makes a configured provider the default for every vault whose owner never chose one.
- `KUMBU_EMBEDDINGS_BYOK` is already ignored when the default is external (`EmbeddingsOptions.ByokOffered`, `src/Kumbu.Server/KumbuOptions.cs:254`).
- Discreet vaults never go on BYOK (`src/Kumbu.Server/Search/IEmbeddingDriver.cs:108`, `src/Kumbu.Server/Api/NoteApi.cs:344`). With an external default, they follow it like any other vault whose owner never chose.

Three things are missing:

1. **Plain http:** The validator accepts plain `http://` only for loopback addresses (`src/Kumbu.Server/KumbuOptionsValidator.cs:230`), so `http://diimitra.local:11434` keeps the server from starting.
2. **A key is required:** A key file is mandatory for every provider that isn't loopback (`KumbuOptionsValidator.cs:240`). An Ollama in the LAN usually has none.
3. **Too many settings:** Six `Kumbu__Embeddings__Providers__…` variables, plus the query prompt, which only the README knows. That is a lot for "use my Ollama".

## Goals

- An **Ollama mode**, switched on by one variable: every vault whose owner never chose a provider is embedded by the operator's Ollama.
- **The admin picks the model:** `0.6b`, `4b` or `8b`. There are good reasons to prefer the 4B model on Ollama to the 8B one, for example memory and speed on the operator's GPU.
- **Bearer token** for deployments behind a relay.
- **Plain http** to an Ollama in the LAN, since Ollama itself speaks only http.

## Non-goals

- Taking away the owner's choice. Owners can still switch a vault back to the internal model ("On this server").
  - **Why:** "err on the side of caution". Keeping the choice costs no extra work: it is today's behaviour, and forcing Ollama would need special cases in the dialog, in Settings and in `PUT /api/vaults/{vault}/embeddings`.
  - Discreet vaults follow the default, Ollama, as they follow any external default today. Their owners can move them to the internal model like any other vault.
- Ollama's native API (`/api/embed`). The OpenAI-compatible endpoint covers everything we need.
- Pulling the model from Kumbu². The admin runs `ollama pull` on their own infrastructure.
- Loosening http for other providers. TensorX and any other `Kumbu:Embeddings:Providers:*` stay https-only.

## Anti-goals

- **A token in plain text on the network.** Whoever sets a token sits behind a relay, and a relay speaks https. A token over plain http would leak it.
- **A silent change of the security promise.** The README, `docs/security-architecture.md` §5.5 and the server's log must say that the Ollama mode sends note text to Ollama, and over plain http, unencrypted.

## Configuration

| Environment (Compose) | Configuration key | Meaning | Default |
|---|---|---|---|
| `KUMBU_OLLAMA_URL` | `Kumbu:Embeddings:Ollama:Url` | Ollama's address, without `/v1`, e.g. `http://diimitra.local:11434` or `https://ollama-relay.example.org`. Set, the Ollama mode is on | empty: off |
| `KUMBU_OLLAMA_MODEL` | `Kumbu:Embeddings:Ollama:Model` | `0.6b`, `4b` or `8b`: which `qwen3-embedding` | `8b` |
| `KUMBU_OLLAMA_TOKEN_FILE` | `Kumbu:Embeddings:Ollama:TokenFile` | Optional: a file holding a bearer token (a Docker secret), read once at startup. Never the token itself in the environment, as with `ApiKeyFile` | empty: no token |
| `KUMBU_OLLAMA_KEEP_ALIVE` | `Kumbu:Embeddings:Ollama:KeepAlive` | A time span (`hh:mm:ss`): when no embedding request went to Ollama for this long, the server sends one, so Ollama keeps the model loaded. `00:00:00` switches it off | `00:04:00` |

What the mode does:

- **It registers a provider named `ollama`.** It goes through the same code path as any configured provider (`EmbeddingProviders.FromOptions`), with:
  - the `openai-compatible` driver;
  - `BaseUrl` `{Url}/v1`;
  - `Model` `qwen3-embedding:{Model}`;
  - `Dimensions` 1024;
  - the Qwen3 query prompt from the README's TensorX example;
  - `Label` "Ollama";
  - a description in the spirit of "Run by this server's operator";
  - the defaults for `MaxBatch` and `TimeoutSeconds`.
- **It makes `ollama` the default.** The effect is that of `KUMBU_EMBEDDINGS_DEFAULT=ollama`, so BYOK is ignored by the existing rule.
- **Changing `KUMBU_OLLAMA_MODEL` re-embeds.** The model key changes (`ollama:qwen3-embedding:4b@1024`), and the existing mechanism embeds again in the background and ranks by words until it is done.

### Startup checks

The server refuses to start, with a message naming the variable, when:

- `KUMBU_OLLAMA_URL` isn't an absolute `http` or `https` URL without path (other than `/`), query or credentials;
- `KUMBU_OLLAMA_MODEL` isn't one of `0.6b`, `4b`, `8b`;
- `KUMBU_OLLAMA_TOKEN_FILE` is set and the URL is `http` to a host that isn't loopback. **Why:** a token over plain http would leak it;
- the token file is missing or empty (as `ApiKeyFile` today);
- `KUMBU_OLLAMA_KEEP_ALIVE` isn't a time span of zero or more;
- a provider named `ollama` is also configured under `Kumbu:Embeddings:Providers`.

**Warning, not refusal:** With an `http` URL to a host that isn't loopback, the server logs a warning at startup. The warning says that note text and search queries go to Ollama unencrypted.

### Keep-alive

**Why:**
- Searches wait at most 5 s for a provider (`OpenAiCompatibleDriver.QueryTimeout`), and a failed query pauses searches for a minute.
- Ollama unloads an idle model after 5 minutes by default (`OLLAMA_KEEP_ALIVE` on Ollama's side), and loading `8b` again usually takes longer than 5 s.
- Without a keep-alive, the first search after a quiet stretch would fall back to words, and so would every search for the next minute.

The default of four minutes stays just below Ollama's five. An operator who raised Ollama's own keep-alive can raise this one too, e.g. to `23:30:00` with Ollama at 24 h. The README explains both sides.

### The web app says when the way is unencrypted

**Why:** honesty is security. The embeddings dialog tells owners, for every external provider: "It is sent encrypted on the way, but {label} reads it in order to answer." (`web/src/shell/EmbeddingsDialog.tsx:131`). For an Ollama over plain http to a host that isn't loopback, that is false.

- **Server:** The provider list (`EmbeddingProviderView`, `src/Kumbu.Server/Api/NoteApi.cs:79`; `GET /api/embeddings`) carries a field `encrypted`. It is `false` only for the Ollama provider over plain http to a host that isn't loopback, and `true` everywhere else.
- **Web:** With `encrypted: false`, the dialog instead says that the text is sent unencrypted over this server's network to {label}, which reads it in order to answer. The exact wording is the builder's, in the dialog's tone.
- This is a branch in an existing text, not a new functional block, so it needs no UX review.

## Decisions on the builder's side (the author's calls, open to the maintainer)

- **Dimensions fixed at 1024 for all three models.** 1024 is the native length of `0.6b`. It is also what the TensorX setup asks for, so storage stays as it is, and Qwen3-Embedding is trained for shortened vectors. Not configurable.
- **In the Ollama mode, only `internal` and `ollama` are on offer** (the maintainer's decision). **Why:** Ollama replaces TensorX. Once the operator provides embeddings for everyone, there is no reason left to send notes to another service.
  - Providers under `Kumbu:Embeddings:Providers` stay configured but aren't offered. The server logs once at startup which ones it ignores.
  - `KUMBU_EMBEDDINGS_DEFAULT` may still name one of them, e.g. `tensorx`, left over from before the switch; it is ignored too, and Ollama is the default. **Why:** a move from TensorX to Ollama shouldn't need two changes to start.
  - A vault whose owner chose an ignored provider follows the default, Ollama. It is embedded again in the background, as after any switch, and its stored choice is kept. If the Ollama mode is switched off later, the vault goes back to the provider its owner chose.
- **No probe of Ollama at startup**, beyond the keep-alive. If Ollama is down or the model isn't pulled, the driver's existing pause and fallback to words apply. The 404 of a missing model already reads "answered 404 Not Found".
  - The builder may add the model's name to that one message for the Ollama provider ("is `qwen3-embedding:4b` pulled?"), if it fits in a line.
- **The http exception is the Ollama mode's alone.** It is not a general setting for providers.
- **The keep-alive request** embeds one fixed text, such as `keep-alive`, never note text, as an indexing request: not as a search query, and without the query prompt. Its answer is discarded.
  - A failure is logged and treated like any other: the provider pauses.
  - The interval counts from the last request to Ollama, so the keep-alive only fills quiet stretches.

## Documentation

- **README:** A subsection "Example: Ollama" or "Ollama mode" under "External embedding providers". It covers the four variables, the http and token rules, the model choice, the keep-alive with Ollama's own `OLLAMA_KEEP_ALIVE`, and that BYOK is ignored. The four variables go into the configuration list too.
- **`.env.example`:** The four variables, commented out, with realistic placeholders. **`compose.yaml`:** pass them through as `Kumbu__Embeddings__Ollama__*`.
- **`docs/security-architecture.md` §5.5:** The Ollama mode, plain http to the operator's own network, and the token only over https.
- **ADR 0076:** see above.
- **The version's changelog in Kumbu²:** an entry under New after the merge.

## Tests

xUnit, written first:

- **Validator:**
  - http to a LAN host passes and warns;
  - http with a token refuses;
  - https with a token passes;
  - an unknown model refuses;
  - `KUMBU_EMBEDDINGS_DEFAULT=tensorx` passes and is ignored;
  - a duplicate `ollama` provider refuses.
- **Options:** The Ollama mode yields the `ollama` provider with the expected base URL, model, dimensions and query prompt, as the default, with BYOK not offered.
- **Provider list:** In the Ollama mode, with TensorX configured as well, the list holds only `internal` and `ollama`. A vault that chose `tensorx` is embedded by Ollama.
- **Driver:** none needed. It is unchanged.
- **Keep-alive:** With a fake time provider and a fake driver:
  - after the interval without a request, exactly one request with the fixed text;
  - a request in between postpones it;
  - `00:00:00` sends none.
- **API:** `GET /api/embeddings` gives `encrypted: false` for Ollama over LAN http, and `true` for https and loopback.
- **Vitest:** the dialog shows the unencrypted text for `encrypted: false` and the existing one otherwise.

A manual check against `http://diimitra.local:11434` with `4b` and `8b`:
- semsearch finds something;
- switching the model re-embeds;
- the dialog says "unencrypted";
- the keep-alive shows in Ollama's `ollama ps` as a renewed UNTIL.

This change goes into 1.0.0-pre.1, to be tried in the maintainer's homelab.

## Open for later

- **Quality:** An evaluation of `4b` and `8b` in Ollama's Q4_K_M quantisation against the evaluation corpus (`docs/notes-search-external.md`) would show how they rank against TensorX and arctic-l. It is not part of this change.
