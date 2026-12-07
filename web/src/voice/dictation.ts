// SPDX-License-Identifier: AGPL-3.0-or-later
import { HttpError } from "../api/client";
import { i18n } from "../i18n/i18n";
import type en from "../i18n/locales/en/voice";
import { parseProperties, splitFrontmatter } from "../note/properties";
import { mintDictationToken, socketUrl, type VoiceInfo } from "./api";
import workletUrl from "./pcmWorklet.ts?worker&url";

export type DictationStatus = "starting" | "listening";

export type DictationEvents = {
  status(status: DictationStatus): void;
  /** What is being said, not final yet: shown beside the text, never in it; "" once committed. */
  partial(text: string): void;
  /** A finished passage, for the caret. */
  commit(text: string): void;
  /** Dictation stopped by itself; why, translated. */
  failed(message: string): void;
};

const PATH = "/v1/speech-to-text/realtime";
const RATE = 16_000;
// A session this close to its end is followed by the next at a pause (a commit), not cut off mid-sentence by its limit.
const RENEW_BEFORE_MS = 15_000;

type Reason = keyof typeof en.dictation.errors;

// ElevenLabs' errors that have a message of their own; any other ends the dictation as `failed`.
const errors: Record<string, Reason> = {
  auth_error: "refused",
  quota_exceeded: "accountQuota",
  rate_limited: "busy",
  resource_exhausted: "busy",
  queue_overflow: "busy",
  insufficient_audio_activity: "silence",
};

/** The note's language for the transcription, ISO 639-1 from `lang` in its frontmatter; null without one. */
export function noteLanguage(content: string): string | null {
  const { frontmatter } = splitFrontmatter(content);
  const lang = frontmatter && parseProperties(frontmatter)?.find((p) => p.key === "lang")?.value;
  const code = typeof lang === "string" ? /^([a-z]{2})(?:[-_][a-z0-9]+)*$/i.exec(lang.trim())?.[1] : undefined;
  return code?.toLowerCase() ?? null;
}

// Int16Array is in the platform's byte order, little-endian in every browser, as `pcm_16000` wants it.
function base64(pcm: ArrayBuffer): string {
  const bytes = new Uint8Array(pcm);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const chunk = (pcm: ArrayBuffer) => JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: base64(pcm), commit: false, sample_rate: RATE });

/**
 * Dictation (voice spec, decision 7): the microphone through the PCM worklet, straight to ElevenLabs' realtime
 * transcription with a single-use token the server mints (decision 1). A session ends at the token's `seconds`; the next
 * starts at once, with what is said meanwhile kept for it, until the month's minutes are spent. Returns stop, which
 * ends everything at once, also while it is still starting.
 */
export function startDictation(info: VoiceInfo, language: string | null, on: DictationEvents): () => void {
  let stopped = false;
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let socket: WebSocket | null = null;
  // Whether the current socket's session has started, and when it will end.
  let running = false;
  let endsAt = Infinity;
  // Audio said while no session is open: the first's start, and the moment between one and the next.
  const waiting: string[] = [];

  const stop = () => {
    if (stopped) return;
    stopped = true;
    stream?.getTracks().forEach((t) => t.stop());
    void context?.close();
    socket?.close();
    socket = null;
    waiting.length = 0;
  };
  const fail = (reason: Reason) => {
    if (stopped) return;
    stop();
    on.failed(i18n.t(`voice.dictation.errors.${reason}`));
  };

  const send = (frame: string) => {
    if (stopped) return;
    if (socket?.readyState === 1) socket.send(frame);
    else waiting.push(frame);
  };

  const connect = async () => {
    let grant: Awaited<ReturnType<typeof mintDictationToken>>;
    try {
      grant = await mintDictationToken();
    } catch (e) {
      if (e instanceof HttpError && e.status === 429) return fail(e.code === "voice-quota" ? "quota" : "tooMany");
      if (e instanceof HttpError && e.status === 409) return fail("noKey");
      return fail("unreachable");
    }
    if (stopped) return;
    const params: Record<string, string> = { model_id: info.sttModel, token: grant.token, audio_format: `pcm_${RATE}`, commit_strategy: "vad" };
    if (language) params.language_code = language;
    const ws = new WebSocket(socketUrl(info, PATH, params));
    socket = ws;
    running = false;
    ws.onopen = () => {
      if (ws !== socket) return;
      endsAt = Date.now() + Number(grant.seconds) * 1000;
      for (const frame of waiting.splice(0)) ws.send(frame);
    };
    ws.onmessage = (e: MessageEvent) => {
      if (ws !== socket) return;
      let message: { message_type?: string; text?: string };
      try {
        message = JSON.parse(String(e.data));
      } catch {
        return;
      }
      switch (message.message_type) {
        case "session_started":
          running = true;
          on.status("listening");
          return;
        case "partial_transcript":
          on.partial(message.text ?? "");
          return;
        case "committed_transcript": {
          const text = message.text?.trim() ?? "";
          on.partial("");
          if (text) on.commit(text);
          if (Date.now() >= endsAt - RENEW_BEFORE_MS) renew();
          return;
        }
        case "session_time_limit_exceeded":
          renew();
          return;
        default:
          if (message.message_type && "error" in message) fail(errors[message.message_type] ?? "failed");
      }
    };
    ws.onclose = () => {
      if (ws !== socket) return;
      // A session that ran has reached its end; one that never started was refused, and asking again would only repeat it.
      if (running) renew();
      else fail("unreachable");
    };
  };

  // The current session ends; what is said from here on waits for the next.
  const renew = () => {
    const old = socket;
    socket = null;
    running = false;
    endsAt = Infinity;
    old?.close();
    void connect();
  };

  void (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      return fail(name === "NotAllowedError" || name === "SecurityError" ? "microphoneDenied" : name === "NotFoundError" ? "noMicrophone" : "microphone");
    }
    if (stopped) return stream.getTracks().forEach((t) => t.stop());
    try {
      // At the microphone's own rate: Firefox can't connect a microphone to a context of another; the worklet resamples.
      context = new AudioContext();
      await context.audioWorklet.addModule(workletUrl);
      if (stopped) return;
      const node = new AudioWorkletNode(context, "pcm-16k");
      node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => send(chunk(e.data));
      context.createMediaStreamSource(stream).connect(node);
      // Connected to the output, which it leaves silent, so that the browser runs it.
      node.connect(context.destination);
      void context.resume();
    } catch {
      return fail("microphone");
    }
    await connect();
  })();

  return stop;
}
