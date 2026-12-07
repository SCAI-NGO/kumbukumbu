// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

type Processor = { process(inputs: Float32Array[][]): boolean; port: { postMessage: ReturnType<typeof vi.fn> } };
let Pcm16k: new () => Processor;

// The worklet's global scope, at a microphone's 48 kHz.
beforeAll(async () => {
  vi.stubGlobal("sampleRate", 48_000);
  vi.stubGlobal(
    "AudioWorkletProcessor",
    class {
      port = { postMessage: vi.fn() };
    },
  );
  vi.stubGlobal("registerProcessor", (_: string, processor: new () => Processor) => void (Pcm16k = processor));
  await import("./pcmWorklet");
});
afterAll(() => vi.unstubAllGlobals());

describe("the PCM worklet", () => {
  it("averages 48 kHz stereo down to 16 kHz mono 16-bit and posts it in chunks of 100 ms", () => {
    const worklet = new Pcm16k();
    // 128 frames at a time, as the audio thread hands them over; left at full scale, right silent.
    const quantum = () => [new Float32Array(128).fill(1), new Float32Array(128)];
    for (let i = 0; i < 37; i++) worklet.process([quantum()]);
    expect(worklet.port.postMessage).not.toHaveBeenCalled();
    worklet.process([quantum()]);
    expect(worklet.port.postMessage).toHaveBeenCalledOnce();
    const posted = new Int16Array(worklet.port.postMessage.mock.calls[0][0] as ArrayBuffer);
    expect(posted).toHaveLength(1600);
    expect(posted.every((s) => s === Math.round(0.5 * 0x7fff) || s === Math.floor(0.5 * 0x7fff))).toBe(true);
  });

  it("keeps running without input", () => {
    expect(new Pcm16k().process([[]])).toBe(true);
  });
});
