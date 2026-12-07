// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from "react";
import type { VoiceInfo } from "./api";
import { startDictation, type DictationStatus } from "./dictation";

export type Dictation = {
  status: DictationStatus | "off";
  /** What is being said, not in the text yet. */
  partial: string;
  /** Why the last dictation stopped by itself, until the next starts or it is dismissed. */
  error: string | null;
  start(language: string | null): void;
  stop(): void;
  dismiss(): void;
};

/**
 * Dictation for Write mode (voice spec, decision 7): each committed passage goes to `onCommit`. It stops on `stop`, as
 * the editor goes (leaving Write mode or the note), and when the tab is hidden: nothing is sent unseen.
 */
export function useDictation(info: VoiceInfo | null, onCommit: (text: string) => void): Dictation {
  const [status, setStatus] = useState<Dictation["status"]>("off");
  const [partial, setPartial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const running = useRef<(() => void) | null>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;

  const stop = useCallback(() => {
    running.current?.();
    running.current = null;
    setStatus("off");
    setPartial("");
  }, []);

  const start = (language: string | null) => {
    if (!info || running.current) return;
    setError(null);
    setStatus("starting");
    const halt = startDictation(info, language, {
      status: setStatus,
      partial: setPartial,
      commit: (text) => commit.current(text),
      failed: (message) => {
        if (running.current !== halt) return;
        running.current = null;
        setStatus("off");
        setPartial("");
        setError(message);
      },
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
      running.current?.();
      running.current = null;
    };
  }, [stop]);

  return { status, partial, error, start, stop, dismiss: () => setError(null) };
}
