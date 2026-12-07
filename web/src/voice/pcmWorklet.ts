// SPDX-License-Identifier: AGPL-3.0-or-later
// The dictation's audio thread (voice spec, decision 7): the microphone at the context's own rate in, 16 kHz mono
// 16-bit PCM out, in chunks of 100 ms posted to the main thread. Loaded by `audioWorklet.addModule` as a file of its
// own (`?worker&url`), so it imports nothing.

// The AudioWorkletGlobalScope's names, which no lib of TypeScript declares.
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: new () => object): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const RATE = 16_000;
const CHUNK = RATE / 10;

class Pcm16k extends AudioWorkletProcessor {
  // Input samples per output sample: 3 at 48 kHz, 2.75625 at 44.1 kHz.
  private readonly step = sampleRate / RATE;
  private position = 0;
  private sum = 0;
  private count = 0;
  private chunk = new Int16Array(CHUNK);
  private filled = 0;

  process(inputs: Float32Array[][]) {
    const channels = inputs[0];
    if (!channels?.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let sample = 0;
      for (const channel of channels) sample += channel[i];
      this.sum += sample / channels.length;
      this.count++;
      this.position++;
      // Each output sample the mean of the input samples it stands for: decimation with a box filter, enough for speech.
      if (this.position < this.step) continue;
      this.position -= this.step;
      const mean = Math.max(-1, Math.min(1, this.sum / this.count));
      this.sum = 0;
      this.count = 0;
      this.chunk[this.filled++] = mean < 0 ? mean * 0x8000 : mean * 0x7fff;
      if (this.filled === CHUNK) {
        this.port.postMessage(this.chunk.buffer, [this.chunk.buffer]);
        this.chunk = new Int16Array(CHUNK);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm-16k", Pcm16k);

// A module, so that its declarations stay its own.
export {};
