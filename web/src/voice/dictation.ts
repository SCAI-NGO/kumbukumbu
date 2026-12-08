// SPDX-License-Identifier: AGPL-3.0-or-later
import { HttpError } from "../api/client";
import { i18n } from "../i18n/i18n";
import type en from "../i18n/locales/en/voice";
import { parseProperties, splitFrontmatter } from "../note/properties";
import { mintDictationToken, socketUrl, type VoiceInfo } from "./api";
import workletUrl from "./pcmWorklet.ts?worker&url";

export type DictationStatus = "starting" | "listening" | "finishing";

export type DictationEvents = {
  status(status: DictationStatus): void;
  /** What is being said, not final yet: shown beside the text, never in it; "" once committed. */
  partial(text: string): void;
  /** A finished passage, for the caret. */
  commit(text: string): void;
  /** Dictation stopped by itself; why, translated. */
  failed(message: string): void;
  /** A finish is done: the last passage is in, or waited for long enough. */
  ended(): void;
};

export type Dictation = {
  /** Lets go of the microphone at once, has what is still being said committed, then closes. Again: closes at once. */
  finish(): void;
  /** Ends everything at once, also while starting or finishing; ended is not called. */
  stop(): void;
};

const PATH = "/v1/speech-to-text/realtime";
const RATE = 16_000;
// A session this close to its end is followed by the next at a pause (a commit), not cut off mid-sentence by its limit.
const RENEW_BEFORE_MS = 15_000;
// How long a finish waits for the last passage; ElevenLabs' answers come within a second when it isn't busy.
const LAST_PASSAGE_MS = 3_000;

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
// No audio, only the request to commit what it has: ElevenLabs' own client ends a session this way.
const COMMIT = JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: "", commit: true, sample_rate: RATE });

/**
 * Dictation (voice spec, decision 7): the microphone through the PCM worklet, straight to ElevenLabs' realtime
 * transcription with a single-use token the server mints (decision 1). A session ends at the token's `seconds`; the next
 * starts at once, with what is said meanwhile kept for it, until the month's minutes are spent. What is still being said
 * when a session ends, by its limit or by finish, is committed first: closing the socket would lose it.
 */
export function startDictation(info: VoiceInfo, language: string | null, on: DictationEvents): Dictation {
  let stopped = false;
  let finishing = false;
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let socket: WebSocket | null = null;
  // Whether the current socket's session has started, and when it will end.
  let running = false;
  let endsAt = Infinity;
  // Whether the current session holds words not committed yet: the partial on show.
  let pending = false;
  // Audio said while no session is open: the first's start, and the moment between one and the next.
  const waiting: string[] = [];
  // Sessions that were asked to commit their last words, each closed by its answer or by its timer.
  const draining = new Map<WebSocket, ReturnType<typeof setTimeout>>();

  const release = () => {
    stream?.getTracks().forEach((t) => t.stop());
    void context?.close();
    waiting.length = 0;
  };
  const drained = (ws: WebSocket) => {
    clearTimeout(draining.get(ws));
    draining.delete(ws);
    ws.close();
    if (finishing && !stopped && draining.size === 0) {
      stopped = true;
      on.ended();
    }
  };
  // The session ends; what it holds uncommitted is asked for first and may still come.
  const drain = (ws: WebSocket) => {
    if (!pending || ws.readyState !== 1) return void ws.close();
    pending = false;
    ws.send(COMMIT);
    draining.set(ws, setTimeout(() => drained(ws), LAST_PASSAGE_MS));
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    release();
    socket?.close();
    socket = null;
    for (const [ws, timer] of draining) {
      clearTimeout(timer);
      ws.close();
    }
    draining.clear();
  };
  const finish = () => {
    if (stopped) return;
    if (finishing) {
      stop();
      return on.ended();
    }
    finishing = true;
    release();
    const ws = socket;
    socket = null;
    if (ws) drain(ws);
    if (ws && draining.has(ws)) return;
    stopped = true;
    on.ended();
  };
  const fail = (reason: Reason) => {
    if (stopped) return;
    stop();
    on.failed(i18n.t(`voice.dictation.errors.${reason}`));
  };

  const send = (frame: string) => {
    if (stopped || finishing) return;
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
    if (stopped || finishing) return;
    const params: Record<string, string> = { model_id: info.sttModel, token: grant.token, audio_format: `pcm_${RATE}`, commit_strategy: "vad" };
    if (language) params.language_code = language;
    const ws = new WebSocket(socketUrl(info, PATH, params));
    socket = ws;
    running = false;
    pending = false;
    ws.onopen = () => {
      if (ws !== socket) return;
      endsAt = Date.now() + Number(grant.seconds) * 1000;
      for (const frame of waiting.splice(0)) ws.send(frame);
    };
    ws.onmessage = (e: MessageEvent) => {
      if (ws !== socket && !draining.has(ws)) return;
      let message: { message_type?: string; text?: string };
      try {
        message = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (ws !== socket) {
        // A draining session: its last passage, or anything else that says none is coming.
        const text = message.message_type === "committed_transcript" ? (message.text?.trim() ?? "") : "";
        if (message.message_type === "partial_transcript") return;
        if (text) on.commit(text);
        if (finishing) on.partial("");
        return drained(ws);
      }
      switch (message.message_type) {
        case "session_started":
          running = true;
          on.status("listening");
          return;
        case "partial_transcript":
          pending = !!message.text?.trim();
          on.partial(message.text ?? "");
          return;
        case "committed_transcript": {
          const text = message.text?.trim() ?? "";
          pending = false;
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
      if (draining.has(ws)) return drained(ws);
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
    if (old) drain(old);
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

  return { finish, stop };
}
