// SPDX-License-Identifier: AGPL-3.0-or-later
// The run the result view shows (AI actions spec §8): one at a time, started from the bee menu or Run again, its text
// streaming in. Kept outside the view, so the menu can start it and the shell host the Translate picker, the Custom prompt
// sheet and the studio.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { create } from "zustand";
import { HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { inVault, vaultOf } from "../api/paths";
import { i18n } from "../i18n/i18n";
import type { NoteView } from "../api/notes";
import { showToast } from "../components/Toast";
import { askIfUntold } from "../outside/store";
import { useEditor } from "../state/editor";
import { modeOf, remember, runAction, type AiAction, type AiLevel, type AiMode, type AiRunAction, type AiStop, type LinkRef, type PromptRef } from "./api";

export type RunPhase = "thinking" | "writing" | "done" | "stopped" | "failed";

/** How far a run is and what it says of itself: a note's, or a picture's description. */
export interface RunProgress {
  level: AiLevel;
  /** The model's name, its upstream's and the effort, once the server has said them. */
  model: string | null;
  upstream: string | null;
  effort: string | null;
  phase: RunPhase;
  /** The characters of reasoning so far, as the server last said. */
  thought: number;
  text: string;
  startedAt: number;
  endedAt: number | null;
  stop: AiStop | null;
  /** The sentence for what went wrong, if anything did. */
  error: string | null;
}

export interface AiRun extends RunProgress {
  /** Tells a run from the one started after it. */
  id: number;
  path: string;
  action: AiRunAction;
  target: string | null;
  /** A custom prompt's, and its name: the result's title and a new note's suffix (spec §8.4). */
  prompt: PromptRef | null;
  name: string | null;
  mode: AiMode;
  /** The note as the run read it: Accept writes on top of this version, Changes compares with this text. */
  base: { version: string; content: string };
  /** The range of `base` it runs on, or null for the note's whole body. */
  selection: Range | null;
  /** The linked notes that went along; none on a selection. */
  links: LinkRef[];
}

/** UTF-16 offsets into a note's text. */
export type Range = { from: number; to: number };
/** A range as an earlier run had it: it means that text only while the note is at `version`. */
export type RangeAt = Range & { version: string };

/** A prompt others can change that the person is asked to accept, and what goes on once she has. */
export interface Accepting {
  /** The prompt's note. */
  prompt: string;
  then(): void;
}

interface RunStore {
  run: AiRun | null;
  accepting: Accepting | null;
  /** The note whose Translate picker is open, from the menu or as "Other language…", there with the range of the run before, null for its whole note. */
  picking: { path: string; on?: RangeAt | null } | null;
  /** The note whose Custom prompt sheet is open, with the prompt to load into its editor (a path), if any. */
  prompting: { path: string; prompt: string | null } | null;
  /** The note whose AI actions studio is open. */
  studio: string | null;
}

export const useAiRun = create<RunStore>(() => ({ run: null, accepting: null, picking: null, prompting: null, studio: null }));

/** The server's refusal of a run with a prompt whose text the person hasn't accepted (ADR 0213). */
const UNACCEPTED = "ai-prompt-unaccepted";

/** What a run is asked to do; a prompt's mode and name are known before the server says them, and maybe that she has to accept it first. */
export interface RunSpec {
  action: AiRunAction;
  level: AiLevel;
  target?: string | null;
  prompt?: { ref: PromptRef; name: string; mode: AiMode; unaccepted?: boolean } | null;
  /** The linked notes that go along, as they were listed; a selection takes none. */
  links?: LinkRef[];
}

let abort: AbortController | null = null;
let ids = 0;

const update = (id: number, change: Partial<AiRun> | ((run: AiRun) => Partial<AiRun>)) =>
  useAiRun.setState(({ run }) => (run?.id === id ? { run: { ...run, ...(typeof change === "function" ? change(run) : change) } } : {}));

/** On a selection every result replaces it, whatever the action's own mode; "show" stays Copy only. */
const modeOn = (selection: Range | null, mode: AiMode): AiMode => (selection && mode !== "show" ? "replace" : mode);

/** Starts a run on the note as it was read (`base`), in place of any run going on; the sheets that asked for it close. */
export async function startRun(path: string, spec: RunSpec, base: AiRun["base"], selection: Range | null = null) {
  abort?.abort();
  const controller = new AbortController();
  abort = controller;
  const id = ++ids;
  const { action, level, prompt = null } = spec;
  const target = spec.target ?? null;
  const links = selection ? [] : (spec.links ?? []);
  useAiRun.setState({
    picking: null,
    prompting: null,
    studio: null,
    run: {
      id,
      path,
      action,
      level,
      target,
      prompt: prompt?.ref ?? null,
      name: prompt?.name ?? null,
      mode: modeOn(selection, prompt?.mode ?? modeOf(action as AiAction)),
      model: null,
      upstream: null,
      effort: null,
      phase: "thinking",
      thought: 0,
      text: "",
      startedAt: Date.now(),
      endedAt: null,
      stop: null,
      error: null,
      base,
      selection,
      links,
    },
  });
  // The upstream the run went through, as its start frame named it; a neutral word where it named none.
  const upstream = () => {
    const run = useAiRun.getState().run;
    return { upstream: (run?.id === id ? run.upstream : null) ?? i18n.t("ai.result.provider") };
  };
  const end = (change: Partial<AiRun>) => update(id, (run) => (run.phase === "stopped" ? {} : { endedAt: Date.now(), ...change }));
  try {
    const body = { vault: vaultOf(path), path: inVault(path), version: base.version, action, level, target, ...(prompt ? { prompt: prompt.ref } : {}), ...(selection ? { selection } : {}), ...(links.length > 0 ? { links } : {}) };
    for await (const frame of runAction(body, controller.signal)) {
      if (frame.t === "start") update(id, (run) => ({ model: frame.model, upstream: frame.upstream, effort: frame.effort, mode: frame.mode, level: frame.level, name: run.prompt && !("text" in run.prompt) && frame.name ? frame.name : run.name }));
      else if (frame.t === "thinking") update(id, { thought: frame.n });
      else if (frame.t === "text") update(id, (run) => ({ phase: run.phase === "stopped" ? run.phase : "writing", text: run.text + frame.d }));
      else if (frame.t === "done")
        return end(frame.stop === "refusal" ? { phase: "failed", stop: frame.stop, error: i18n.t("ai.result.refusal", upstream()) } : { phase: "done", stop: frame.stop });
      else if (frame.t === "error") return end({ phase: "failed", error: i18n.t(`ai.result.errors.${frame.kind}`, upstream()) });
    }
    // Ended without saying so: the connection went.
    end({ phase: "failed", error: i18n.t("ai.result.brokeOff") });
  } catch (e) {
    if (controller.signal.aborted) return;
    // Changed since the list was read, or since the run before: the same run again once it is accepted.
    if (e instanceof HttpError && e.code === UNACCEPTED && prompt?.ref.path) {
      closeRun();
      return openAcceptance(prompt.ref.path, () => void startRun(path, spec, base, selection));
    }
    // The same run once she was told where its text goes.
    if (askIfUntold(e, "note", () => void startRun(path, spec, base, selection))) return closeRun();
    end({ phase: "failed", error: errorText(e) });
  } finally {
    if (abort === controller) abort = null;
  }
}

/** Ends the stream; the text so far stays, to copy, not to accept. */
export function stopRun() {
  const run = useAiRun.getState().run;
  if (!run || (run.phase !== "thinking" && run.phase !== "writing")) return;
  abort?.abort();
  update(run.id, { phase: "stopped", endedAt: Date.now() });
}

/** Closes the result view, stopping a run still going. */
export function closeRun() {
  abort?.abort();
  useAiRun.setState({ run: null });
}

export const openPicker = (path: string, on?: RangeAt | null) => useAiRun.setState({ picking: { path, on } });
export const closePicker = () => useAiRun.setState({ picking: null });
export const openPrompts = (path: string, prompt: string | null = null) => useAiRun.setState({ prompting: { path, prompt }, studio: null });
export const closePrompts = () => useAiRun.setState({ prompting: null });
export const openStudio = (path: string) => useAiRun.setState({ studio: path });
export const openAcceptance = (prompt: string, then: () => void) => useAiRun.setState({ accepting: { prompt, then } });
export const closeAcceptance = () => useAiRun.setState({ accepting: null });
export const closeStudio = () => useAiRun.setState({ studio: null });

/** The open editor's selection in this note, if an action can run on it. */
export const useSelected = (path: string) => useEditor((s) => (s.selected?.path === path ? s.selected : null));

/** Set while a start saves the text first: a second press meanwhile starts nothing. */
let starting = false;

/**
 * Starts a run on the note as this app has it, and remembers its level (and target, or prompt) as the server will. While
 * the note is open in Edit mode its text is saved first. What it runs on is settled by the press: what is selected there
 * then, or `on`, an earlier run's range (Run again), null its whole note. Where the text can't be saved, or the range or
 * the note isn't on the server what it is in the editor, nothing runs and a message says why.
 */
export function useRun() {
  const queryClient = useQueryClient();
  return useCallback(
    async (path: string, spec: RunSpec, on?: RangeAt | null) => {
      if (starting) return;
      const here = () => {
        const { selected, live } = useEditor.getState();
        return { selected: selected?.path === path ? selected : null, text: live?.path === path ? live.text : null };
      };
      const pressed = here();
      const wanted = on === undefined && pressed.selected ? (pressed.text ?? "").slice(pressed.selected.from, pressed.selected.to) : null;
      if (useEditor.getState().putText?.path === path) {
        starting = true;
        try {
          if (!(await useEditor.getState().beforeRead?.({ reread: false }))) return showToast(i18n.t("ai.run.notSaved"));
        } finally {
          starting = false;
        }
      }
      const note = queryClient.getQueryData<NoteView>(["note", path]);
      if (!note) return;
      const now = here();
      // Another device's newer version, not taken over yet: a result on it could not go into this text.
      if (now.text !== null && now.text !== note.content.replace(/\r\n?/g, "\n")) return showToast(i18n.t("ai.run.newer"));
      let range: Range | null = on ?? null;
      if (on && on.version !== note.version) return showToast(i18n.t("ai.run.changed"));
      if (wanted !== null) {
        // CRLF: the editor's offsets are not the server's.
        if (now.text !== null && now.text !== note.content) return showToast(i18n.t("ai.run.differs"));
        // Saving can move the text (formulas recalculated), and the caret may be elsewhere by now: never another text, nor the whole note.
        const ranges = pressed.text === note.content ? [pressed.selected] : [now.selected, pressed.selected];
        range = ranges.find((r) => r && note.content.slice(r.from, r.to) === wanted) ?? null;
        if (!range) return showToast(i18n.t("ai.run.changed"));
      }
      const start = () => {
        remember(queryClient, spec.action, spec.level, spec.target ?? null, spec.prompt?.ref ?? null);
        void startRun(path, spec, { version: note.version, content: note.content }, range && { from: range.from, to: range.to });
      };
      if (spec.prompt?.unaccepted && spec.prompt.ref.path) openAcceptance(spec.prompt.ref.path, start);
      else start();
    },
    [queryClient],
  );
}

/** Starts a built-in action: `useRun` for the menu, the picker and Run again. */
export function useStartRun() {
  const run = useRun();
  return useCallback((path: string, action: AiAction, level: AiLevel, target: string | null = null, on?: RangeAt | null) => run(path, { action, level, target }, on), [run]);
}
