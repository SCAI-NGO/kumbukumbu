# 0099. Voice goes from the browser to ElevenLabs with single-use tokens

- **Date:** 2026-12-07
- **Status:** Proposed
- **Decided by:** Chris
- **Spec:** [Voice: dictation and read-aloud](../superpowers/specs/2026-12-07-voice-dictation-and-read-aloud-design.md)

## Context

Dictation and read-aloud need realtime speech-to-text and fast text-to-speech; ElevenLabs offers both in the interface's eight languages. Its API takes a long-lived key, which may not reach a browser, but it mints single-use tokens (15 minutes, consumed on use) for its realtime transcription and text-to-speech WebSockets, and answers CORS for any origin. Kumbu² so far connects nowhere but its own origin (ADR 0092), and a company may not want its audio and notes to go to ElevenLabs at all.

## Decision

The server mints a single-use token per dictation or reading, with the operator's key or the person's own sealed key (as with TensorX: an operator key leaves no room for own keys), and the browser opens the WebSocket to ElevenLabs with it. Audio and text never pass through the server. The feature is off unless the operator sets `KUMBU_VOICE`; only then does the Content Security Policy allow the one `wss://` host and the privacy statement describe it. The operator chooses the region (data residency) and zero retention for everyone.

## Why

No key leaves the server, and the server carries no audio streams: a WebSocket proxy through it would add load, latency and code and protect nothing a single-use token doesn't. Off by default keeps an instance that doesn't use voice one that connects nowhere else, and lets a company decide on ElevenLabs' terms before anything hints at the feature.

## Consequences

The browser's IP address and the audio or text reach ElevenLabs directly; the privacy statement must say so in all eight languages. The Content Security Policy is no longer a constant. Minting is rationed per session, and only a person's session mints. A change of ElevenLabs' token or socket protocol breaks voice until we follow it.
