// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { readFrames, type Frame } from "./api";

/** A stream that hands out `chunks` one read at a time, as a slow connection would. */
function streamOf(chunks: (string | Uint8Array)[]) {
  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks.shift();
      if (next === undefined) controller.close();
      else controller.enqueue(typeof next === "string" ? encoder.encode(next) : next);
    },
    cancel() {
      cancelled = true;
    },
  });
  return { stream, cancelled: () => cancelled };
}

async function all(stream: ReadableStream<Uint8Array>) {
  const out: Frame[] = [];
  for await (const frame of readFrames(stream)) out.push(frame);
  return out;
}

describe("the NDJSON frame reader", () => {
  it("reads a frame a line, several to a chunk", async () => {
    const { stream } = streamOf(['{"t":"start","level":"quick","model":"Claude Haiku 5.5","upstream":"Anthropic","effort":"low","mode":"replace"}\n{"t":"thinking"}\n{"t":"thinking","n":120}\n', '{"t":"text","d":"Hi"}\n{"t":"done","stop":"end_turn","in":3,"out":1}\n']);
    expect(await all(stream)).toEqual([
      { t: "start", level: "quick", model: "Claude Haiku 5.5", upstream: "Anthropic", effort: "low", mode: "replace" },
      { t: "thinking", n: 0 },
      { t: "thinking", n: 120 },
      { t: "text", d: "Hi" },
      { t: "done", stop: "end_turn", in: 3, out: 1 },
    ]);
  });

  it("reads a start without an effort, for a model that takes none, and without an upstream, as a server before upstreams sent it", async () => {
    const { stream } = streamOf(['{"t":"start","level":"quick","model":"GLM 5.3 Flash","upstream":"Anthropic","effort":null,"mode":"show"}\n{"t":"start","level":"quick","model":"Claude Haiku 5.5","effort":"low","mode":"replace"}\n']);
    expect(await all(stream)).toEqual([
      { t: "start", level: "quick", model: "GLM 5.3 Flash", upstream: "Anthropic", effort: null, mode: "show" },
      { t: "start", level: "quick", model: "Claude Haiku 5.5", upstream: null, effort: "low", mode: "replace" },
    ]);
  });

  it("joins a line split over chunks, a character's bytes split too", async () => {
    const bytes = new TextEncoder().encode('{"t":"text","d":"Grüße"}\n');
    const cut = bytes.indexOf(0xc3) + 1;
    const { stream } = streamOf(['{"t":"te', bytes.slice(0, cut).slice(8), bytes.slice(cut), '{"t":"done","stop":"max_tokens","in":1,"out":2}']);
    expect(await all(stream)).toEqual([
      { t: "text", d: "Grüße" },
      // The last line needs no line break.
      { t: "done", stop: "max_tokens", in: 1, out: 2 },
    ]);
  });

  it("skips blank lines, lines it can't read and frames it doesn't know", async () => {
    const { stream } = streamOf(['\n{"t":"text","d":"a"}\r\n', "not json\n", '{"t":"later"}\n{"t":"text","d":5}\n', '{"t":"error","kind":"rate"}\n{"t":"error","kind":"odd"}\n']);
    expect(await all(stream)).toEqual([{ t: "text", d: "a" }, { t: "error", kind: "rate" }, { t: "error", kind: "unavailable" }]);
  });

  it("closes the answer when left early", async () => {
    const { stream, cancelled } = streamOf(['{"t":"text","d":"a"}\n', '{"t":"text","d":"b"}\n']);
    for await (const frame of readFrames(stream)) {
      expect(frame).toEqual({ t: "text", d: "a" });
      break;
    }
    expect(cancelled()).toBe(true);
  });
});
