// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { i18n, languages, loadLanguage, mainTag } from "../i18n/i18n";
import { useChosenVoice, useVoiceReady, useVoices, voiceToUse } from "./api";
import { Player } from "./player";
import { Reader, readingLanguage, startAt, type ReadingState } from "./reader";
import ReadingControl from "./ReadingControl";
import { chunk, toSpeech, type SpeechSegment } from "./speech";

/** The tint of the block being read: the accent, softly, a little past the text without moving it. */
const TINT = ["bg-accent/10", "ring-4", "ring-accent/10", "rounded-[2px]"];

/** The outermost elements of the note shown whose lines lie in the segment's: the block, or a table's or list's parts. */
function blocksOf(article: HTMLElement, segment: SpeechSegment): HTMLElement[] {
  const inside = [...article.querySelectorAll<HTMLElement>("[data-line]")].filter((e) => {
    const from = Number(e.dataset.line);
    return from >= segment.line && Number(e.dataset.lineEnd ?? from) <= segment.endLine && !e.closest(".k-embed");
  });
  return inside.filter((e) => !inside.some((o) => o !== e && o.contains(e)));
}

/** Brings the block into view where it isn't wholly on screen, as little as it takes. */
function follow(block: HTMLElement) {
  const scroller = block.closest<HTMLElement>("[data-note-scroller]");
  if (!scroller) return;
  const view = scroller.getBoundingClientRect();
  const box = block.getBoundingClientRect();
  if (box.top >= view.top && box.bottom <= view.bottom) return;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  block.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
}

// Made in the press that started it or asked for a table's rows: a browser lets audio start only in answer to one.
const newPlayer = () => {
  const player = new Player();
  void player.resume();
  return player;
};

/**
 * Reading the note shown aloud (voice spec, decisions 8, 9 and 12), mounted while it reads: from the block `clicked` last
 * (its line), else the top, in the note's `lang`, else the interface's language. The block heard is tinted in
 * `article` and followed; a click on a table being read reads its rows next. `onEnd` once it has ended, been stopped,
 * or its failure was closed. Below the note's scroller, which the control floats over.
 */
export default function ReadAloud({
  content,
  article,
  clicked,
  onEnd,
}: {
  content: string;
  article: RefObject<HTMLElement | null>;
  clicked: RefObject<number | null>;
  onEnd(): void;
}) {
  const info = useVoiceReady("read");
  const [chosen] = useChosenVoice();
  const voices = useVoices(!!info);
  const voice = info && voiceToUse(info, chosen, voices.data?.voices);
  const noVoice = !!info && !voice && (voices.isSuccess || voices.isError);
  const [state, setState] = useState<ReadingState | null>(null);
  const reader = useRef<Reader | null>(null);
  // What the session starts from, as it was at the press: a later edit of the note doesn't restart it.
  const start = useRef(content);

  useLayoutEffect(() => {
    if (!voice || !info) return;
    const model = info.ttsModel;
    const player = newPlayer();
    let cancelled = false;
    const content = start.current;
    const startLine = clicked.current;
    const language = readingLanguage(content, i18n.resolvedLanguage ?? "en");
    // The interface's language of the same main tag says the announcements: `zh` is read with `zh-TW`'s words.
    const spoken = languages.find((l) => mainTag(l.code) === language)?.code;
    void (async () => {
      try {
        if (spoken) await loadLanguage(spoken);
      } catch {
        // The announcements are said in the interface's language then.
      }
      if (cancelled) return;
      const t = i18n.getFixedT(spoken ?? i18n.resolvedLanguage ?? "en");
      const segments = chunk(toSpeech(content, t), 1000);
      if (segments.length === 0) return void (player.close(), setState({ status: "ended", index: 0 }));
      reader.current = new Reader({ segments, start: startAt(segments, startLine), voice, language, model, player, restart: newPlayer, onChange: setState });
      reader.current.start();
    })();
    return () => {
      cancelled = true;
      if (reader.current) reader.current.stop();
      else player.close();
      reader.current = null;
    };
  }, [voice, clicked]);

  // Over: the parent lets it go; a failure stays until it is closed.
  const status = noVoice ? "failed" : state?.status;
  useEffect(() => {
    if (status === "ended" || status === "stopped") onEnd();
  }, [status, onEnd]);

  // Leaving the page stops it, as leaving the note does.
  useEffect(() => {
    const leave = () => onEnd();
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [onEnd]);

  // The block heard, tinted, and followed where it leaves the screen.
  const index = state && (state.status === "playing" || state.status === "paused") ? state.index : null;
  useEffect(() => {
    const segment = index === null ? undefined : reader.current?.segment(index);
    if (!segment || !article.current) return;
    const blocks = blocksOf(article.current, segment);
    blocks.forEach((b) => b.classList.add(...TINT));
    if (blocks[0]) follow(blocks[0]);
    return () => blocks.forEach((b) => b.classList.remove(...TINT));
  }, [index, article]);

  // A click on the table being read reads its rows next, and is no click to write.
  useEffect(() => {
    const at = article.current;
    if (index === null || !at) return;
    const onClick = (e: MouseEvent) => {
      const segment = reader.current?.segment(index);
      if (!segment?.rows || !(e.target instanceof Element)) return;
      if (!blocksOf(at, segment).some((b) => b.contains(e.target as Element))) return;
      if (reader.current?.readRows()) e.preventDefault();
    };
    at.addEventListener("click", onClick);
    return () => at.removeEventListener("click", onClick);
  }, [index, article]);

  const analyser = useCallback(() => reader.current?.analyser, []);
  if (status !== "playing" && status !== "paused" && status !== "failed") return null;
  return (
    <div className="pointer-events-none relative h-0 flex-none">
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2">
        <ReadingControl
          status={status}
          error={noVoice ? "voice.reading.errors.voice" : state?.error}
          analyser={analyser}
          onPause={() => reader.current?.pause()}
          onResume={() => reader.current?.resume()}
          onStop={() => (reader.current?.stop(), onEnd())}
        />
      </div>
    </div>
  );
}
