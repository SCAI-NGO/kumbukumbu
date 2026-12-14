// SPDX-License-Identifier: AGPL-3.0-or-later
import { vi } from "vitest";
import { FakeSocket } from "./socket";

/** The audio graph, as far as dictation touches it. */
export class FakeContext {
  static all: FakeContext[] = [];
  closed = false;
  destination = {};
  audioWorklet = { addModule: vi.fn(async () => {}) };
  constructor() {
    FakeContext.all.push(this);
  }
  createMediaStreamSource = vi.fn(() => ({ connect: vi.fn() }));
  resume = vi.fn(async () => {});
  close = vi.fn(async () => void (this.closed = true));
}

/** The PCM worklet's node: `chunk` is 100 ms of audio from it. */
export class FakeNode {
  static all: FakeNode[] = [];
  port: { onmessage: ((e: { data: ArrayBuffer }) => void) | null } = { onmessage: null };
  connect = vi.fn();
  constructor(
    readonly context: FakeContext,
    readonly name: string,
  ) {
    FakeNode.all.push(this);
  }
  chunk(samples: number[] = [1, -1]) {
    this.port.onmessage?.({ data: new Int16Array(samples).buffer });
  }
}

/**
 * A microphone, the Web Audio API and WebSockets, all fake, for dictation (voice spec, decision 7); taken away again
 * by vi.unstubAllGlobals() and the next call. `track.stop` says whether the microphone was let go.
 */
export function fakeMicrophone() {
  FakeSocket.all = [];
  FakeContext.all = [];
  FakeNode.all = [];
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn(async (_: MediaStreamConstraints) => ({ getTracks: () => [track] }) as unknown as MediaStream);
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("AudioWorkletNode", FakeNode);
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  return { track, getUserMedia };
}

/** The dictation's sockets, among the app's own. */
export const dictationSockets = () => FakeSocket.all.filter((s) => s.url.includes("/v1/speech-to-text/realtime"));

/** `GET /api/voice` where voice is offered and this person may use it. */
export const voiceReady = { host: "api.elevenlabs.io", ttsModel: "eleven_v4_turbo", sttModel: "scribe_v3_live", defaultVoice: null, byok: false, ready: true, last4: null, zeroRetention: false, region: "default", usage: null, read: true, dictate: true, page: null };
