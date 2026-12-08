// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../api/client";
import { FakeContext, FakeNode, fakeMicrophone } from "../test/microphone";
import { FakeSocket } from "../test/socket";
import { mintDictationToken, type VoiceInfo } from "./api";
import { noteLanguage, startDictation } from "./dictation";

vi.mock("./api", async (actual) => ({ ...(await actual<typeof import("./api")>()), mintDictationToken: vi.fn() }));
const mint = vi.mocked(mintDictationToken);

const info = { host: "api.eu.residency.elevenlabs.io", sttModel: "scribe_v3_live", zeroRetention: false } as VoiceInfo;

let track: ReturnType<typeof fakeMicrophone>["track"];
let getUserMedia: ReturnType<typeof fakeMicrophone>["getUserMedia"];

function events() {
  return { status: vi.fn(), partial: vi.fn(), commit: vi.fn(), failed: vi.fn(), ended: vi.fn() };
}

/** Lets the awaited steps of starting (microphone, worklet, token) run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  ({ track, getUserMedia } = fakeMicrophone());
  mint.mockReset();
  mint.mockResolvedValue({ token: "t1", seconds: 120 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function started(language: string | null = "de") {
  const on = events();
  const { stop, finish } = startDictation(info, language, on);
  await settle();
  const socket = FakeSocket.all.at(-1)!;
  socket.open();
  socket.frame({ message_type: "session_started", session_id: "s1" });
  return { on, stop, finish, socket, node: FakeNode.all[0], context: FakeContext.all[0] };
}

describe("dictation", () => {
  it("asks for the microphone with echo cancellation and noise suppression, and runs the worklet at the context's own rate", async () => {
    await started();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: true, noiseSuppression: true } });
    expect(FakeContext.all).toHaveLength(1);
    expect(FakeContext.all[0].audioWorklet.addModule).toHaveBeenCalledOnce();
    expect(FakeNode.all[0].name).toBe("pcm-16k");
  });

  it("opens the realtime socket at the region's host with the single-use token, the model and the note's language", async () => {
    const { socket } = await started("de");
    const url = new URL(socket.url);
    expect(`${url.protocol}//${url.host}${url.pathname}`).toBe("wss://api.eu.residency.elevenlabs.io/v1/speech-to-text/realtime");
    expect(Object.fromEntries(url.searchParams)).toEqual({ model_id: "scribe_v3_live", token: "t1", audio_format: "pcm_16000", commit_strategy: "vad", language_code: "de" });
  });

  it("leaves the language to ElevenLabs where it has none, and asks for zero retention where the operator did", async () => {
    const on = events();
    startDictation({ ...info, zeroRetention: true }, null, on);
    await settle();
    const url = new URL(FakeSocket.all[0].url);
    expect(url.searchParams.has("language_code")).toBe(false);
    expect(url.searchParams.get("enable_logging")).toBe("false");
  });

  it("sends each chunk of audio as base64 PCM at 16 kHz, uncommitted", async () => {
    const { socket, node } = await started();
    node.chunk([1, -1]);
    expect(socket.sent).toEqual([{ message_type: "input_audio_chunk", audio_base_64: btoa("\x01\x00\xff\xff"), commit: false, sample_rate: 16000 }]);
  });

  it("keeps the audio spoken before the socket opens, and sends it once it does", async () => {
    const on = events();
    startDictation(info, "en", on);
    await settle();
    FakeNode.all[0].chunk([2]);
    const socket = FakeSocket.all[0];
    expect(socket.sent).toEqual([]);
    socket.open();
    expect(socket.sent).toHaveLength(1);
  });

  it("says it listens once the session has started", async () => {
    const { on } = await started();
    expect(on.status).toHaveBeenLastCalledWith("listening");
  });

  it("hands on partial transcripts, and committed ones for the caret, clearing the partial", async () => {
    const { on, socket } = await started();
    socket.frame({ message_type: "partial_transcript", text: "Hello wor" });
    expect(on.partial).toHaveBeenLastCalledWith("Hello wor");
    socket.frame({ message_type: "committed_transcript", text: " Hello world." });
    expect(on.commit).toHaveBeenCalledWith("Hello world.");
    expect(on.partial).toHaveBeenLastCalledWith("");
    socket.frame({ message_type: "committed_transcript", text: "  " });
    expect(on.commit).toHaveBeenCalledOnce();
  });

  it("stops the microphone, the audio and the socket on stop, and sends nothing after", async () => {
    const { stop, socket, node, context } = await started();
    stop();
    expect(track.stop).toHaveBeenCalled();
    expect(context.closed).toBe(true);
    expect(socket.closed).toBe(true);
    node.chunk();
    expect(socket.sent).toEqual([]);
  });

  it("cleans up what started meanwhile when stopped before the microphone answered", async () => {
    const on = events();
    const { stop } = startDictation(info, "en", on);
    stop();
    await settle();
    expect(track.stop).toHaveBeenCalled();
    expect(FakeContext.all.every((c) => c.closed)).toBe(true);
    expect(FakeSocket.all).toEqual([]);
    expect(mint).not.toHaveBeenCalled();
  });

  it("starts the next session at once when the server ends this one at its limit, and goes on sending to it", async () => {
    const { on, socket, node } = await started();
    mint.mockResolvedValueOnce({ token: "t2", seconds: 120 });
    socket.frame({ message_type: "session_time_limit_exceeded", error: "Maximum session duration reached" });
    node.chunk([3]);
    await settle();
    expect(socket.closed).toBe(true);
    const next = FakeSocket.all[1];
    expect(new URL(next.url).searchParams.get("token")).toBe("t2");
    next.open();
    expect(next.sent).toHaveLength(1);
    expect(on.failed).not.toHaveBeenCalled();
  });

  it("starts the next session when the server closes a running one", async () => {
    const { socket } = await started();
    socket.drop(1000);
    await settle();
    expect(FakeSocket.all).toHaveLength(2);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("starts the next session at a pause, a commit, once the session nears its end", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { socket } = await started();
    socket.frame({ message_type: "committed_transcript", text: "Early." });
    expect(FakeSocket.all).toHaveLength(1);
    vi.setSystemTime(Date.now() + 110_000);
    socket.frame({ message_type: "committed_transcript", text: "Late." });
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.closed).toBe(true);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("stops with its own message when the month's minutes are spent", async () => {
    const { on, socket, context } = await started();
    mint.mockRejectedValueOnce(new HttpError(429, "This month's dictation minutes are spent.", undefined, "voice-quota"));
    socket.frame({ message_type: "session_time_limit_exceeded", error: "limit" });
    await settle();
    expect(FakeSocket.all).toHaveLength(1);
    expect(on.failed).toHaveBeenCalledWith("This month's dictation minutes are used up.");
    expect(track.stop).toHaveBeenCalled();
    expect(context.closed).toBe(true);
  });

  it("says when too many dictations were started", async () => {
    mint.mockRejectedValueOnce(new HttpError(429, "Too many dictations started; try again in a minute."));
    const on = events();
    startDictation(info, "en", on);
    await settle();
    expect(on.failed).toHaveBeenCalledWith("Too many dictations started. Try again in a minute.");
  });

  it("has a message of its own for a microphone the browser may not use", async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    const on = events();
    startDictation(info, "en", on);
    await settle();
    expect(on.failed).toHaveBeenCalledWith("The browser may not use the microphone. Allow it for this site to dictate.");
    expect(mint).not.toHaveBeenCalled();
  });

  it("stops with a translated message on an error from ElevenLabs", async () => {
    const { on, socket } = await started();
    socket.frame({ message_type: "auth_error", error: "Invalid token" });
    expect(on.failed).toHaveBeenCalledWith("ElevenLabs refused the dictation.");
    expect(socket.closed).toBe(true);
    socket.drop(1008);
    await settle();
    expect(FakeSocket.all).toHaveLength(1);
  });

  const commitFrame = { message_type: "input_audio_chunk", audio_base_64: "", commit: true, sample_rate: 16000 };

  it("on finish lets go of the microphone at once, has what is still being said committed, hands it on and then closes", async () => {
    const { on, finish, socket, node, context } = await started();
    socket.frame({ message_type: "partial_transcript", text: "auf jeden Fall sicher vor" });
    finish();
    expect(track.stop).toHaveBeenCalled();
    expect(context.closed).toBe(true);
    expect(socket.sent).toEqual([commitFrame]);
    expect(socket.closed).toBe(false);
    node.chunk();
    expect(socket.sent).toHaveLength(1);
    socket.frame({ message_type: "committed_transcript", text: "auf jeden Fall sicher vorbei." });
    expect(on.commit).toHaveBeenCalledWith("auf jeden Fall sicher vorbei.");
    expect(socket.closed).toBe(true);
    expect(on.ended).toHaveBeenCalledOnce();
  });

  it("finishes at once when nothing is being said", async () => {
    const { on, finish, socket } = await started();
    socket.frame({ message_type: "partial_transcript", text: "Hello" });
    socket.frame({ message_type: "committed_transcript", text: "Hello." });
    finish();
    expect(socket.sent).toEqual([]);
    expect(socket.closed).toBe(true);
    expect(on.ended).toHaveBeenCalledOnce();
  });

  it("waits three seconds at most for the last passage", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { on, finish, socket } = await started();
    socket.frame({ message_type: "partial_transcript", text: "Hello" });
    finish();
    await vi.advanceTimersByTimeAsync(2_900);
    expect(socket.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(socket.closed).toBe(true);
    expect(on.ended).toHaveBeenCalledOnce();
    socket.frame({ message_type: "committed_transcript", text: "Hello." });
    expect(on.commit).not.toHaveBeenCalled();
  });

  it("ends quietly when the socket closes or ElevenLabs refuses the commit while finishing, and stops at once when finished again", async () => {
    const first = await started();
    first.socket.frame({ message_type: "partial_transcript", text: "Hello" });
    first.finish();
    first.socket.frame({ message_type: "commit_throttled", error: "Commit throttled" });
    expect(first.socket.closed).toBe(true);
    expect(first.on.ended).toHaveBeenCalledOnce();
    expect(first.on.failed).not.toHaveBeenCalled();

    const second = await started();
    second.socket.frame({ message_type: "partial_transcript", text: "Hello" });
    second.finish();
    second.socket.drop(1000);
    await settle();
    expect(second.on.ended).toHaveBeenCalledOnce();
    expect(FakeSocket.all).toHaveLength(2);

    const third = await started();
    third.socket.frame({ message_type: "partial_transcript", text: "Hello" });
    third.finish();
    third.finish();
    expect(third.socket.closed).toBe(true);
    expect(third.on.ended).toHaveBeenCalledOnce();
  });

  it("has what is still being said committed when a session reaches its limit, while the next one starts", async () => {
    const { on, socket } = await started();
    socket.frame({ message_type: "partial_transcript", text: "mitten im Sa" });
    socket.frame({ message_type: "session_time_limit_exceeded", error: "Maximum session duration reached" });
    expect(socket.sent).toEqual([commitFrame]);
    expect(socket.closed).toBe(false);
    await settle();
    expect(FakeSocket.all).toHaveLength(2);
    socket.frame({ message_type: "committed_transcript", text: "mitten im Satz." });
    expect(on.commit).toHaveBeenCalledWith("mitten im Satz.");
    expect(socket.closed).toBe(true);
    expect(on.ended).not.toHaveBeenCalled();
  });

  it("stops rather than retrying when a socket closes before its session started", async () => {
    const on = events();
    startDictation(info, "en", on);
    await settle();
    FakeSocket.all[0].drop(1006);
    await settle();
    expect(FakeSocket.all).toHaveLength(1);
    expect(on.failed).toHaveBeenCalledWith("ElevenLabs could not be reached for the dictation.");
  });
});

describe("the note's language", () => {
  it("is the frontmatter's lang, as ISO 639-1, else none", () => {
    expect(noteLanguage("---\nlang: de-CH\n---\nText")).toBe("de");
    expect(noteLanguage("---\nlang: FR\n---\n")).toBe("fr");
    expect(noteLanguage("---\ntitle: x\n---\n")).toBeNull();
    expect(noteLanguage("lang: de")).toBeNull();
    expect(noteLanguage("---\nlang: deutsch\n---\n")).toBeNull();
  });
});
