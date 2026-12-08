// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from "react";
import type { VoiceInfo } from "./api";
import { startDictation, type Dictation as Running, type DictationStatus } from "./dictation";

export type Dictation = {
  status: DictationStatus | "off";
  /** What is being said, not in the text yet. */
  partial: string;
  /** Why the last dictation stopped by itself, until the next starts or it is dismissed. */
  error: string | null;
  start(language: string | null): void;
  /** Ends it once what is still being said is in; again, at once. */
  stop(): void;
  /** Ends it at once, for when its words would have no place to go. */
  abort(): void;
  dismiss(): void;
};

/**
 * Dictation for Write mode (voice spec, decision 7): each committed passage goes to `onCommit`. It finishes on `stop` and
 * when the tab is hidden, the microphone let go at once and the last passage still typed: nothing is sent unseen. It
 * ends at once on `abort` and as the editor goes (leaving Write mode or the note).
 */
export function useDictation(info: VoiceInfo | null, onCommit: (text: string) => void): Dictation {
  const [status, setStatus] = useState<Dictation["status"]>("off");
  const [partial, setPartial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const running = useRef<Running | null>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;

  const ended = useCallback(() => {
    running.current = null;
    setStatus("off");
    setPartial("");
  }, []);
  const stop = useCallback(() => {
    if (!running.current) return;
    setStatus("finishing");
    running.current.finish();
  }, []);
  const abort = useCallback(() => {
    running.current?.stop();
    ended();
  }, [ended]);

  const start = (language: string | null) => {
    if (!info || running.current) return;
    setError(null);
    setStatus("starting");
    const halt: Running = startDictation(info, language, {
      // A session starting while finishing says nothing: the finish has the word.
      status: (next) => running.current === halt && setStatus((now) => (now === "finishing" ? now : next)),
      partial: (text) => running.current === halt && setPartial(text),
      commit: (text) => commit.current(text),
      failed: (message) => {
        if (running.current !== halt) return;
        ended();
        setError(message);
      },
      ended: () => running.current === halt && ended(),
    });
    running.current = halt;
  };

  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") stop();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      running.current?.stop();
      running.current = null;
    };
  }, [stop]);

  return { status, partial, error, start, stop, abort, dismiss: () => setError(null) };
}
