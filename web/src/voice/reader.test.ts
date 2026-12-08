// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../api/client";
import type { Scheduled } from "./player";
import { errorKey, Reader, readingLanguage, startAt, type ReadingState, type Speaker } from "./reader";
import type { SpeechSegment } from "./speech";

/** A player whose clock the test moves and whose fetches it answers. */
class FakePlayer implements Speaker {
  now = 0;
  analyser = undefined;
  readonly asked: { text: string; voice: string; language: string | undefined; answer(s: Scheduled): Promise<void>; fail(e: unknown): Promise<void> }[] = [];
  enqueue = vi.fn(
    (text: string, voice: string, language: string | undefined) =>
      new Promise<Scheduled>((resolve, reject) => {
        this.asked.push({
          text,
          voice,
          language,
          answer: async (s) => (resolve(s), await settle()),
          fail: async (e) => (reject(e), await settle()),
        });
      }),
  );
  pause = vi.fn();
  resume = vi.fn();
  close = vi.fn();
}

const settle = () => new Promise<void>((r) => setTimeout(r, 0));

const seg = (text: string, line: number, rows?: string[]): SpeechSegment => ({ text, kind: rows ? "table" : "paragraph", start: 0, end: 0, line, endLine: line, rows });

const blocks = [seg("One.", 1), seg("Two.", 3), seg("Three.", 5)];

function reading(segments = blocks, start = 0, player = new FakePlayer(), restart?: () => Speaker) {
  const states: ReadingState[] = [];
  const reader = new Reader({ segments, start, voice: "v1", language: "de", model: "eleven_v4_turbo", player, restart, onChange: (s) => states.push(s) });
  reader.start();
  return { reader, player, states, last: () => states.at(-1)! };
}

afterEach(() => vi.useRealTimers());

describe("Reader", () => {
  it("starts with the block it is given, in the voice and language given", () => {
    const { player, last, reader } = reading(blocks, 1);
    expect(player.asked.map((a) => [a.text, a.voice, a.language])).toEqual([["Two.", "v1", "de"]]);
    expect(last()).toMatchObject({ status: "playing", index: 1 });
    reader.stop();
  });

  it("fetches one block ahead of what plays, never more than two", async () => {
    const { player, reader } = reading();
    await player.asked[0].answer({ start: 0, end: 2, marks: [] });
    // The first block plays: the second is asked for.
    expect(player.asked.map((a) => a.text)).toEqual(["One.", "Two."]);
    await player.asked[1].answer({ start: 2, end: 4, marks: [] });
    reader.tick();
    // Two scheduled: the third waits until the first has been heard.
    expect(player.asked).toHaveLength(2);
    player.now = 2.1;
    reader.tick();
    expect(player.asked.map((a) => a.text)).toEqual(["One.", "Two.", "Three."]);
    reader.stop();
  });

  it("says which block is heard, and where in it by the marks", async () => {
    const { player, reader, last } = reading();
    await player.asked[0].answer({ start: 0, end: 2, marks: [{ index: 0, time: 0 }, { index: 2, time: 0.5 }, { index: 3, time: 1 }] });
    await player.asked[1].answer({ start: 2, end: 4, marks: [{ index: 0, time: 2 }] });
    player.now = 0.7;
    reader.tick();
    expect(reader.position()).toEqual({ index: 0, offset: 2 });
    player.now = 2.5;
    reader.tick();
    expect(last()).toMatchObject({ index: 1 });
    expect(reader.position()).toEqual({ index: 1, offset: 0 });
    reader.stop();
  });

  it("ends once the last block has been heard, and lets the player go", async () => {
    const { player, reader, last } = reading([seg("Only.", 1)]);
    await player.asked[0].answer({ start: 0, end: 1, marks: [] });
    player.now = 1;
    reader.tick();
    expect(last()).toMatchObject({ status: "ended" });
    expect(player.close).toHaveBeenCalled();
  });

  it("pauses and resumes the player", () => {
    const { player, reader, last } = reading();
    reader.pause();
    expect(player.pause).toHaveBeenCalled();
    expect(last().status).toBe("paused");
    reader.resume();
    expect(player.resume).toHaveBeenCalled();
    expect(last().status).toBe("playing");
    reader.stop();
  });

  it("stops at once: the player closed, a late answer ignored", async () => {
    const { player, reader, last } = reading();
    reader.stop();
    expect(player.close).toHaveBeenCalled();
    expect(last().status).toBe("stopped");
    await player.asked[0].fail(new DOMException("aborted", "AbortError"));
    expect(last().status).toBe("stopped");
    expect(player.asked).toHaveLength(1);
  });

  it("sends square brackets as parentheses, so no text is taken for an audio tag", () => {
    const { player, reader } = reading([seg("See [laughs] and [[Plan]].", 1)]);
    expect(player.asked[0].text).toBe("See (laughs) and ((Plan)).");
    reader.stop();
  });

  it("sends emoji as audio tags to a v4 model", () => {
    const { player, reader } = reading([seg("Done 😂", 1)]);
    expect(player.asked[0].text).toBe("Done [laugh]");
    reader.stop();
  });

  it("passes a block of emoji alone without a request where the model has no tags", () => {
    const player = new FakePlayer();
    const states: ReadingState[] = [];
    const reader = new Reader({ segments: [seg("🎉", 1), seg("Two.", 3)], start: 0, voice: "v1", language: "de", model: "eleven_flash_v2_5", player, onChange: (s) => states.push(s) });
    reader.start();
    reader.tick();
    expect(player.asked.map((a) => a.text)).toEqual(["Two."]);
    reader.stop();
  });

  it("fails with the month's quota spent, and says so in words", async () => {
    const { player, last } = reading();
    await player.asked[0].fail(new HttpError(429, "spent", undefined, "voice-quota"));
    expect(last()).toMatchObject({ status: "failed", error: "voice.reading.errors.quota" });
    expect(player.close).toHaveBeenCalled();
  });

  it("reads a table's rows next on request, in a new player", async () => {
    const second = new FakePlayer();
    const { player, reader, last } = reading([seg("A table.", 1, ["Row 1.", "Row 2."]), seg("After.", 5)], 0, new FakePlayer(), () => second);
    await player.asked[0].answer({ start: 0, end: 2, marks: [] });
    expect(reader.readRows()).toBe(true);
    expect(player.close).toHaveBeenCalled();
    expect(last()).toMatchObject({ status: "playing", index: 1 });
    expect(reader.segment(1)).toMatchObject({ text: "Row 1.", line: 1 });
    expect(second.asked.map((a) => a.text)).toEqual(["Row 1."]);
    await second.asked[0].answer({ start: 0, end: 1, marks: [] });
    expect(second.asked.map((a) => a.text)).toEqual(["Row 1.", "Row 2."]);
    // Its rows once only.
    expect(reader.readRows()).toBe(false);
    reader.stop();
  });

  it("reads no rows where the block heard has none", () => {
    const { reader } = reading();
    expect(reader.readRows()).toBe(false);
    reader.stop();
  });
});

describe("errorKey", () => {
  it("names each refusal", () => {
    expect(errorKey(new HttpError(429, "", undefined, "voice-quota"))).toBe("voice.reading.errors.quota");
    expect(errorKey(new HttpError(429, ""))).toBe("voice.reading.errors.busy");
    expect(errorKey(new HttpError(400, ""))).toBe("voice.reading.errors.voice");
    expect(errorKey(new HttpError(409, ""))).toBe("voice.reading.errors.noKey");
    expect(errorKey(new HttpError(502, ""))).toBe("voice.reading.errors.keyRefused");
    expect(errorKey(new HttpError(503, ""))).toBe("voice.reading.errors.unreachable");
    expect(errorKey(new TypeError("Failed to fetch"))).toBe("voice.reading.errors.unreachable");
  });
});

describe("startAt", () => {
  const segments = [seg("One.", 1), { ...seg("A list item.", 3), endLine: 5 }, seg("Three.", 8)];
  it("starts at the block clicked, else the next one, else the top", () => {
    expect(startAt(segments, null)).toBe(0);
    expect(startAt(segments, 4)).toBe(1);
    expect(startAt(segments, 7)).toBe(2);
    expect(startAt(segments, 20)).toBe(0);
  });
});

describe("readingLanguage", () => {
  it("is the note's lang, by its main tag, else the interface's", () => {
    expect(readingLanguage("---\nlang: de-AT\n---\nHallo", "en")).toBe("de");
    expect(readingLanguage("---\ntitle: x\n---\nHello", "fr")).toBe("fr");
    expect(readingLanguage("Hello", "ja")).toBe("ja");
    expect(readingLanguage("Hello", "zh-TW")).toBe("zh");
    expect(readingLanguage("---\nlang: not a language\n---\n", "en")).toBe("en");
  });
});
