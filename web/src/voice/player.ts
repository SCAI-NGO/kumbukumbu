// SPDX-License-Identifier: AGPL-3.0-or-later
import { api, HttpError } from "../api/client";

/** When a character of a block is heard: its index in the block's text and the time on the player's clock. */
export type Mark = { index: number; time: number };

/** A block as it was scheduled: when its audio starts and ends on the player's clock, and its characters' marks. */
export type Scheduled = { start: number; end: number; marks: Mark[] };

/** One line of ElevenLabs' stream with timestamps, as the server passes it on. */
type Line = {
  audio_base64?: string | null;
  alignment?: { characters?: string[]; character_start_times_seconds?: number[] } | null;
};

const SAMPLE_RATE = 24_000;

/** Base64 16-bit little-endian PCM to the samples Web Audio plays. */
export function pcmToFloats(base64: string): Float32Array<ArrayBuffer> {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(bytes.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  return samples;
}

/** The JSON lines of a stream, as they complete. */
async function* lines(stream: ReadableStream<Uint8Array>): AsyncGenerator<Line> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read();
    rest += decoder.decode(value, { stream: !done });
    let newline: number;
    while ((newline = rest.indexOf("\n")) >= 0) {
      const line = rest.slice(0, newline).trim();
      rest = rest.slice(newline + 1);
      if (line) yield JSON.parse(line) as Line;
    }
    if (done) break;
  }
  if (rest.trim()) yield JSON.parse(rest) as Line;
}

/**
 * Plays blocks of speech one after another through Web Audio (voice spec, decision 8): each block's text goes to
 * `POST /api/voice/speech`, and its 24 kHz PCM is scheduled right after the block before, so blocks fetched ahead
 * play without a gap. Every sound passes `analyser`, for the reading control's spectrum. One player per reading.
 */
export class Player {
  readonly context = new AudioContext({ latencyHint: "playback" });
  readonly analyser: AnalyserNode;
  private next = 0;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private readonly abort = new AbortController();

  constructor() {
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 64;
    this.analyser.connect(this.context.destination);
  }

  /** The player's clock, in seconds; marks and blocks are on it. */
  get now(): number {
    return this.context.currentTime;
  }

  /**
   * Fetches one block and schedules its audio as it arrives; resolves once all of it is scheduled. Throws the
   * server's refusal as an `HttpError` (a spent quota is 429 with the code `voice-quota`), or an `AbortError` once closed.
   */
  async enqueue(text: string, voice: string, language: string | undefined): Promise<Scheduled> {
    return this.play(await api.POST("/api/voice/speech", { body: { text, voice, language }, parseAs: "stream", signal: this.abort.signal }));
  }

  /** A voice's sample sentence in `language`, one of the interface's: listening before choosing. The server makes each
   * voice's sample once a day per language, so listening again costs nothing. */
  async sample(voice: string, language: string): Promise<Scheduled> {
    return this.play(await api.POST("/api/voice/sample", { body: { voice, language }, parseAs: "stream", signal: this.abort.signal }));
  }

  private async play({ data, error, response }: { data?: ReadableStream<Uint8Array> | null; error?: unknown; response: Response }): Promise<Scheduled> {
    if (!response.ok || !data) {
      const body = error as { error?: string; code?: string } | undefined;
      throw new HttpError(response.status, body?.error ?? "", undefined, body?.code);
    }
    this.next = Math.max(this.next, this.now + 0.05);
    const start = this.next;
    const marks: Mark[] = [];
    let index = 0;
    for await (const line of lines(data)) {
      const at = this.next;
      if (line.audio_base64) this.schedule(pcmToFloats(line.audio_base64));
      // Each line's alignment counts from the start of its own audio.
      const chars = line.alignment?.characters ?? [];
      const times = line.alignment?.character_start_times_seconds ?? [];
      chars.forEach((c, i) => {
        marks.push({ index, time: at + (times[i] ?? 0) });
        index += c.length;
      });
    }
    return { start, end: this.next, marks };
  }

  private schedule(samples: Float32Array<ArrayBuffer>) {
    if (samples.length === 0) return;
    const buffer = this.context.createBuffer(1, samples.length, SAMPLE_RATE);
    buffer.copyToChannel(samples, 0);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser);
    source.onended = () => this.sources.delete(source);
    this.sources.add(source);
    source.start(this.next);
    this.next += buffer.duration;
  }

  /** When everything scheduled so far has been heard, on the player's clock. */
  get end(): number {
    return this.next;
  }

  pause = () => this.context.suspend();

  resume = () => this.context.resume();

  /** Stops at once: what is fetched is dropped, what plays falls silent. */
  close() {
    this.abort.abort();
    for (const source of this.sources) source.stop();
    this.sources.clear();
    void this.context.close();
  }
}
