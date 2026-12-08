// SPDX-License-Identifier: AGPL-3.0-or-later
// Reading a note aloud (voice spec, decisions 8 and 12): its blocks fetched one ahead of what plays, and which is heard.
import { HttpError } from "../api/client";
import { mainTag } from "../i18n/i18n";
import { parseProperties, splitFrontmatter } from "../note/properties";
import type { Mark, Scheduled } from "./player";
import type { SpeechSegment } from "./speech";
import { forSpeech } from "./teal";

/** What the reader needs of a player (`Player`), so the tests can move its clock. */
export interface Speaker {
  readonly now: number;
  readonly analyser?: AnalyserNode;
  enqueue(text: string, voice: string, language: string | undefined): Promise<Scheduled>;
  pause(): unknown;
  resume(): unknown;
  close(): void;
}

/** Where a reading is: the block heard (an index into its segments), and why it is over once it is. */
export type ReadingState = {
  status: "playing" | "paused" | "ended" | "stopped" | "failed";
  index: number;
  /** For `failed`: the translation key of what went wrong. */
  error?: string;
};

/** The translation key for why a block couldn't be read: the server's refusal, else ElevenLabs out of reach. */
export function errorKey(e: unknown): string {
  if (e instanceof HttpError) {
    if (e.status === 429) return e.code === "voice-quota" ? "voice.reading.errors.quota" : "voice.reading.errors.busy";
    if (e.status === 400) return "voice.reading.errors.voice";
    if (e.status === 409) return "voice.reading.errors.noKey";
    if (e.status === 502) return "voice.reading.errors.keyRefused";
  }
  return "voice.reading.errors.unreachable";
}

/** Where reading starts: the block on the clicked line (1-based), else the first after it, else the top. */
export function startAt(segments: SpeechSegment[], line: number | null): number {
  if (line === null) return 0;
  const at = segments.findIndex((s) => s.endLine >= line);
  return at < 0 ? 0 : at;
}

/** The language a note is read in: its `lang` (by the main tag, `de-AT` is `de`), else the interface's (`zh-TW` is `zh`). */
export function readingLanguage(markdown: string, fallback: string): string {
  const { frontmatter } = splitFrontmatter(markdown);
  const lang = frontmatter === null ? undefined : parseProperties(frontmatter)?.find((p) => p.key === "lang")?.value;
  const main = typeof lang === "string" ? lang.trim().toLowerCase().split(/[-_]/)[0] : "";
  return /^[a-z]{2,3}$/.test(main) ? main : mainTag(fallback);
}

type Entry = Scheduled & { index: number };

/** How often the reader looks at the clock: often enough for the tint, and timers still run in a hidden tab. */
const TICK_MS = 100;

/**
 * One reading of a note, from `start` to the end of `segments`. Each block is fetched when the one before starts to be
 * heard, so at most two are scheduled and a stop wastes at most one; the block heard is the first whose audio hasn't
 * ended, else the one on its way. `restart` gives a new player where a table's rows are read next (the old one's
 * fetched block can't be taken back).
 */
export class Reader {
  private queue: SpeechSegment[];
  private next: number;
  private fetching: number | null = null;
  private scheduled: Entry[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private state: ReadingState;
  private player: Speaker;
  private readonly voice: string;
  private readonly language: string | undefined;
  private readonly model: string;
  private readonly restart: () => Speaker;
  private readonly onChange: (state: ReadingState) => void;

  constructor(o: {
    segments: SpeechSegment[];
    start: number;
    voice: string;
    language: string | undefined;
    /** The reading model: v4 hears emoji as audio tags (decision 13). */
    model: string;
    player: Speaker;
    restart?: () => Speaker;
    onChange(state: ReadingState): void;
  }) {
    this.queue = o.segments;
    this.next = o.start;
    this.voice = o.voice;
    this.language = o.language;
    this.model = o.model;
    this.player = o.player;
    this.restart = o.restart ?? (() => o.player);
    this.onChange = o.onChange;
    this.state = { status: "playing", index: o.start };
  }

  start() {
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.onChange(this.state);
    this.tick();
  }

  private get over() {
    return this.state.status === "ended" || this.state.status === "stopped" || this.state.status === "failed";
  }

  /** The player's spectrum, for the reading control. */
  get analyser(): AnalyserNode | undefined {
    return this.player.analyser;
  }

  /** The segment at `index` as read: a table's rows are segments of their own once asked for. */
  segment(index: number): SpeechSegment | undefined {
    return this.queue[index];
  }

  /** Looks at the clock: lets heard blocks go, asks for the next, says when the block heard changes or all is read. */
  tick() {
    if (this.over) return;
    const now = this.player.now;
    this.scheduled = this.scheduled.filter((e) => e.end > now);
    if (this.fetching === null && this.scheduled.length < 2 && this.next < this.queue.length) void this.fetch(this.next++);
    const index = this.scheduled[0]?.index ?? this.fetching;
    if (index === null) return this.finish("ended");
    if (index !== this.state.index) this.set({ ...this.state, index });
  }

  /** The block heard and the offset in its text of the character heard last, by the alignment's marks. */
  position(): { index: number; offset: number } {
    const entry = this.scheduled[0];
    const now = this.player.now;
    let mark: Mark | undefined;
    if (entry?.index === this.state.index) for (const m of entry.marks) if (m.time <= now) mark = m;
    return { index: this.state.index, offset: mark?.index ?? 0 };
  }

  pause() {
    if (this.state.status !== "playing") return;
    void this.player.pause();
    this.set({ ...this.state, status: "paused" });
  }

  resume() {
    if (this.state.status !== "paused") return;
    void this.player.resume();
    this.set({ ...this.state, status: "playing" });
  }

  stop() {
    if (!this.over) this.finish("stopped");
  }

  /**
   * A table's rows, read next: where the block heard is a table's announcement, its rows go in after it and reading
   * goes on with them, in a new player. False where there are none (another block, or rows already read).
   */
  readRows(): boolean {
    const at = this.state.index;
    const table = this.queue[at];
    if (this.over || !table?.rows?.length) return false;
    const rows = table.rows.map((text) => ({ ...table, text, rows: undefined }));
    this.queue = [...this.queue.slice(0, at), { ...table, rows: undefined }, ...rows, ...this.queue.slice(at + 1)];
    this.player.close();
    this.player = this.restart();
    this.scheduled = [];
    this.fetching = null;
    this.next = at + 1;
    this.set({ status: "playing", index: at + 1 });
    this.tick();
    return true;
  }

  private async fetch(index: number) {
    const player = this.player;
    this.fetching = index;
    const text = forSpeech(this.queue[index].text, this.model);
    let scheduled: Scheduled;
    try {
      // A block of emoji alone says nothing to a model without audio tags: it passes without a request.
      scheduled = text ? await player.enqueue(text, this.voice, this.language) : { start: player.now, end: player.now, marks: [] };
    } catch (e) {
      if (player === this.player && !this.over) this.finish("failed", errorKey(e));
      return;
    }
    // Stopped, or a table's rows came in between: this block is the old player's.
    if (player !== this.player || this.over) return;
    this.fetching = null;
    this.scheduled.push({ ...scheduled, index });
    this.tick();
  }

  private finish(status: "ended" | "stopped" | "failed", error?: string) {
    clearInterval(this.timer);
    this.player.close();
    this.set({ ...this.state, status, error });
  }

  private set(state: ReadingState) {
    this.state = state;
    this.onChange(state);
  }
}
