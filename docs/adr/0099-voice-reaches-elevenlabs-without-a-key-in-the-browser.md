# 0099. Voice reaches ElevenLabs without a key in the browser, and under quotas

- **Date:** 2026-12-07
- **Status:** Proposed
- **Decided by:** Chris
- **Spec:** [Voice: dictation and read-aloud](../superpowers/specs/2026-12-07-voice-dictation-and-read-aloud-design.md)

## Context

Dictation and read-aloud need realtime speech-to-text and fast text-to-speech; ElevenLabs offers both in the interface's eight languages. Its API takes a long-lived key, which may not reach a browser, but it mints single-use tokens (15 minutes, consumed on use) for its realtime transcription and text-to-speech WebSockets, and answers CORS for any origin. Kumbu² so far connects nowhere but its own origin (ADR 0092), and a company may not want its audio and notes to go to ElevenLabs at all.

## Decision

For dictation the server mints a single-use token, with the operator's key or the person's own sealed key (as with TensorX: an operator key leaves no room for own keys), and the browser opens the transcription WebSocket to ElevenLabs with it: the microphone's audio never passes through the server. Reading aloud goes through the server, which sends a block's text to ElevenLabs and streams the audio back, so that it can count characters against a quota. The feature is off unless the operator sets `KUMBU_VOICE`; only then does the Content Security Policy allow the one `wss://` host and the privacy statement describe it. The operator chooses the region (data residency) and zero retention for everyone. Juvenile voices are filtered out of every voice list and refused for reading, always: no setting switches the rule off.

## Why

No key leaves the server. The microphone's stream is the heavy part, and a token caps its session, so dictation is metered at the mint without carrying it. A text-to-speech token caps nothing, so reading, small and already the server's own text, goes through the server, which knows exactly what each block costs (ElevenLabs answers its `Character-Cost`). The juvenile-voice rule is Second Circuit's stance in all its products, as in chatsundere's ADR 0040: hard against harm, openly stated, narrow enough to stay credible. Off by default keeps an instance that doesn't use voice one that connects nowhere else, and lets a company decide on ElevenLabs' terms before anything hints at the feature.

## Consequences

The browser's IP address and the microphone's audio reach ElevenLabs directly, the text to read from the server; the privacy statement must say so in all eight languages. The Content Security Policy is no longer a constant. Voice is rationed per person and, with the operator's key, under monthly quotas; only a person's session may use it. Its list of terms grows by curation only, and a voice it hides wrongly stays hidden. A change of ElevenLabs' token or socket protocol breaks voice until we follow it.
