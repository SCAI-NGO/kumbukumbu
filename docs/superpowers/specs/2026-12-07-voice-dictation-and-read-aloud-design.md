# Voice: dictation and read-aloud

**Status:** proposed on 2026-12-07, its own track (not part of 1.0.0-pre.3); asked for by Chris on 2026-12-07, decisions 2, 3 and 5 his. ADR [0099](../../adr/0099-voice-goes-from-the-browser-to-elevenlabs-with-single-use-tokens.md).

## Goal

People speak a note instead of typing it, and listen to a note instead of reading it: dictation inserts what they say at the caret in Write mode, read-aloud speaks a note in Read mode the way a person would read it out (a table is announced, not spelled cell by cell). Both use ElevenLabs, which has realtime speech-to-text and fast text-to-speech in the eight languages of the interface. The operator switches the feature on; it is off by default and then leaves no trace.

## What was checked (2026-12-07)

- `api.elevenlabs.io` answers CORS preflights with `Access-Control-Allow-Origin: *` and allows every header and method.
- `POST /v1/single-use-token/{type}` mints a token for `realtime_scribe` (realtime transcription) and `tts_websocket` (text-to-speech over a WebSocket), with an API key; a token is consumed on use and expires after 15 minutes, and a `realtime_scribe` token takes `max_session_duration_seconds`.
- The browser opens `wss://…/v1/speech-to-text/realtime?token=…` and `wss://…/v1/text-to-speech/{voice}/stream-input?single_use_token=…` with such a token, no key. ElevenLabs documents this as the way for clients. Our cloud sandbox can't open WebSockets through its proxy, so the handshake itself is checked on staging before the merge.
- Models from `GET /v1/models`: `eleven_v4_turbo` (94 languages, about 100 ms), `eleven_flash_v2_5` (32 languages, half the price per character), `eleven_v4`, `eleven_v3`; `eleven_turbo_v2*` are deprecated. Realtime transcription: `scribe_v3_live` and `scribe_v2_realtime`.
- Hosts per region: `api.elevenlabs.io`, `api.us.elevenlabs.io`, and the data residency hosts `api.eu.residency.elevenlabs.io`, `api.in.residency.elevenlabs.io`, `api.sg.residency.elevenlabs.io`. `enable_logging=false` on both sockets is ElevenLabs' zero retention mode, which only their enterprise accounts may use.

## Decisions

1. **The server mints, the browser talks.** The server never hands out a key: for each dictation or reading, the web app asks `POST /api/voice/token` for a single-use token of the kind it needs, and opens the WebSocket to ElevenLabs itself. Audio and text don't pass through the server. Why: no long-lived key (the operator's or the person's) ever reaches a browser, the server carries no audio streams and needs no WebSocket proxy, and latency is ElevenLabs' alone. A proxy through the server was weighed and lost: it adds load, a second hop and code, and protects nothing the token doesn't already.
2. **Off unless the operator switches it on.** `KUMBU_VOICE` (default `false`). Off, the server answers `/api/voice/*` with 404, the web app shows no button and no settings, the Content Security Policy is the one of today, and the privacy statement has no section on it. On, `connect-src` gains exactly one origin, `wss://` of the configured host. Why (Chris): a company may ask about ElevenLabs' privacy, terms and data retention first; until it has, nothing may hint at the feature, and an instance that never uses it must stay one that connects nowhere else.
3. **Who pays, as with TensorX.** With an operator key (`KUMBU_VOICE_ELEVENLABS_KEY`) everyone uses it and nobody is offered a key of their own. Without one, and with `KUMBU_VOICE_BYOK=true`, each person may save their own ElevenLabs key (Settings › External › Voice): checked with one request, sealed under a key derived from their user key as the TensorX key is, sealed again when the user key changes, only its last four characters shown again. Without either, voice is off for everyone, as if `KUMBU_VOICE` were false. Why: the same two modes people already know from search by meaning (BYOK spec), and one key in force per person, so nobody wonders whose account paid.
4. **Tokens are rationed.** A session may mint 6 tokens a minute; a dictation token closes its session after `KUMBU_VOICE_MAX_DICTATION_SECONDS` (default 600). Only a person's session mints, never an agent's key or connection. Why: a stolen session can't burn through the account faster than a person speaks, and an agent has nothing to say into a microphone.
5. **Privacy settings for operators.** `KUMBU_VOICE_REGION` (`default`, `us`, `eu`, `in`, `sg`) picks the host for both minting and sockets; with a residency region the key must be one of that ElevenLabs environment. `KUMBU_VOICE_ZERO_RETENTION=true` sends `enable_logging=false` on both sockets. Both hold for own keys too: the operator, not the person, answers for where data goes. Why (Chris): a company's first questions are where the audio goes and whether it is kept.
6. **Models and voice.** `KUMBU_VOICE_TTS_MODEL` (default `eleven_v4_turbo`) and `KUMBU_VOICE_STT_MODEL` (default `scribe_v3_live`). The voice: each person picks one in Settings › External › Voice from the account's voices (`GET /api/voice/voices`, which the server asks ElevenLabs for with the key and keeps for 10 minutes), with a short sample; the default is `KUMBU_VOICE_DEFAULT_VOICE`, else the account's first premade voice. The choice is kept per device (`useDeviceState`). Why: Chris asked for v4 Turbo, the fast model that covers all eight languages; voices are personal and per device like the theme.
7. **Dictation.** A microphone button in the Write toolbar and `Mod+Shift+.` start and stop it, for the textarea editor and CodeMirror alike. While it runs, the button pulses, the partial transcript shows greyed at the caret and is not in the text yet, and each committed transcript (ElevenLabs' voice activity detection, `commit_strategy=vad`) is inserted at the caret as typed text, so undo takes it back sentence by sentence. Audio is captured with `getUserMedia` and an `AudioWorklet` as 16 kHz PCM. The language is the note's (`lang` in its frontmatter), else the interface's; ElevenLabs detects others. Leaving Write mode, the note or the tab stops it; nothing is sent while it is stopped. Why: the caret is where typed text goes too, and partials that change under the caret would fight the person's own typing.
8. **Read-aloud.** A speaker button in Read mode reads the note from the top, or from the block the person clicked last; a second press stops. The block being read is highlighted and scrolled into view. Text is sent in blocks of up to 1,000 characters, so reading starts at once, and played with Media Source Extensions (MP3). Why: per block is fine enough to follow, and needs no character alignment.
9. **What is read.** A Markdown-to-speech layer in the web app turns the note's syntax tree (remark, as the view parses it) into plain sentences, in the note's language, else the interface's:
   - frontmatter, comments and HTML are skipped;
   - headings are read with a pause after them;
   - a table is announced, "A table with 5 rows and 3 columns: Name, Date, Status.", and its rows are not read; a click on its announcement while reading reads it row by row ("Row 1: Name Ada, Date 3 May, Status done.");
   - a code block is announced with its language and length, "A Python code block, 12 lines.", and skipped; inline code is read as its text;
   - a link, wikilink or embed is read as its text (a wikilink's alias, else the note's name); an image by its alt text, else "an image"; a diagram, chart or formula is announced ("A diagram.", "A formula.");
   - a callout is read with its kind ("Warning: …"), a task with its state ("done:", "open:"), list items one by one.
   The announcements are translated in all eight languages. Why (Chris): read cell by cell a table is noise; announced, the listener knows it's there and can ask for it.
10. **The privacy statement says it.** A section `<!-- if:voice -->` in all eight languages: while dictating, the microphone's audio, and while reading aloud, the note's text, go from the browser straight to ElevenLabs (with the region the operator chose), together with the browser's IP address; under ElevenLabs' terms and, if the operator chose it, with zero retention. Nothing goes while neither runs.

## Server

`KumbuOptions.Voice` (`VoiceOptions`: `Enabled`, `ElevenLabsKey`, `Byok`, `Region`, `ZeroRetention`, `TtsModel`, `SttModel`, `DefaultVoice`, `MaxDictationSeconds`; `Offered` is true when enabled and either key mode is possible). `src/Kumbu.Server/Voice/`: `VoiceKeys` (the sealed own key, after `EmbeddingsKeys`, with its rotation in `UserKeyRotation`), `ElevenLabsClient` (mint a token, list voices, check a key; a named `HttpClient` to the region's host only, nothing configurable by a person), `VoiceApi`:

- `GET /api/voice` → `{ offered, byok, keySaved, last4, host, ttsModel, sttModel, defaultVoice, zeroRetention, region }`; 404 while off.
- `POST /api/voice/token` `{ kind: "dictation" | "reading" }` → `{ token }`; session only, rationed, 409 when the person has no key to use.
- `GET /api/voice/voices` → `[{ id, name, language, previewUrl }]`; the preview's audio is fetched by the server and served from `/api/voice/voices/{id}/preview`, so `media-src` stays `'self'`.
- `PUT` and `DELETE /api/voice/key`: as the embeddings key, in the password window.

`Security.ContentSecurityPolicy` becomes a function of the options: `connect-src 'self' wss://<host>` only while voice is offered. `LegalTexts` gains the `voice` feature.

## Web app

`web/src/voice/`: `api.ts` (queries), `speech.ts` (Markdown to speech segments, pure, the bulk of the tests), `reader.ts` (the TTS socket and MSE playback), `dictation.ts` (microphone, worklet, the STT socket), `pcmWorklet.ts`. `ReadActions` gets the speaker button, `MarkdownToolbar`/`EditorToolbar` the microphone, `MarkdownEditor` and `CodeMirrorSource` an insert-at-caret and a partial-transcript decoration. Settings › External gets a Voice tab (key, voice with sample). Every string in all eight locales; sizes in rem.

## Tests

xUnit: options and the off switch (404s, no `connect-src`), token minting with a fake ElevenLabs (kind, region host, `max_session_duration_seconds`, rationing, no key → 409, agent caller refused), own key sealed, rotated, removed, operator key hides BYOK, the privacy section only when on. Vitest: `speech.ts` on every rule of decision 9 in two languages, the dictation insert at the caret in both editors (with a fake socket), the toolbar and Read buttons only when offered, the settings tab. Staging, by hand with Chris's key: both handshakes, a dictation into each editor, a long note read aloud.

## Out

Voice for agents (MCP), reading a selection, word-by-word highlighting, speed and pitch settings, per-user quotas and usage counters, other providers, offline voices (the browser's own `speechSynthesis`), dictating commands ("new paragraph").
