// SPDX-License-Identifier: AGPL-3.0-or-later
// The run the result view shows (AI actions spec §8): one at a time, started from the bee menu or Run again, its text
// streaming in. Kept outside the view, so the menu can start it and the shell host the Translate picker.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { create } from "zustand";
import { errorText } from "../api/error-text";
import { inVault, vaultOf } from "../api/paths";
import { i18n } from "../i18n/i18n";
import type { NoteView } from "../api/notes";
import { modeOf, remember, runAction, type AiAction, type AiLevel, type AiMode, type AiStop } from "./api";

export type RunPhase = "thinking" | "writing" | "done" | "stopped" | "failed";

export interface AiRun {
  /** Tells a run from the one started after it. */
  id: number;
  path: string;
  action: AiAction;
  level: AiLevel;
  target: string | null;
  mode: AiMode;
  /** The model's name and effort, once the server has said them. */
  model: string | null;
  effort: string | null;
  phase: RunPhase;
  text: string;
  startedAt: number;
  endedAt: number | null;
  stop: AiStop | null;
  /** The sentence for what went wrong, if anything did. */
  error: string | null;
  /** The note as the run read it: Accept writes on top of this version, Changes compares with this text. */
  base: { version: string; content: string };
}

interface RunStore {
  run: AiRun | null;
  /** The note whose Translate picker is open, from the menu or as "Other language…". */
  picking: string | null;
}

export const useAiRun = create<RunStore>(() => ({ run: null, picking: null }));

let abort: AbortController | null = null;
let ids = 0;

const update = (id: number, change: Partial<AiRun> | ((run: AiRun) => Partial<AiRun>)) =>
  useAiRun.setState(({ run }) => (run?.id === id ? { run: { ...run, ...(typeof change === "function" ? change(run) : change) } } : {}));

/** Starts `action` on the note as it was read (`base`), in place of any run going on. */
export async function startRun(path: string, action: AiAction, level: AiLevel, target: string | null, base: AiRun["base"]) {
  abort?.abort();
  const controller = new AbortController();
  abort = controller;
  const id = ++ids;
  useAiRun.setState({
    picking: null,
    run: { id, path, action, level, target, mode: modeOf(action), model: null, effort: null, phase: "thinking", text: "", startedAt: Date.now(), endedAt: null, stop: null, error: null, base },
  });
  const end = (change: Partial<AiRun>) => update(id, (run) => (run.phase === "stopped" ? {} : { endedAt: Date.now(), ...change }));
  try {
    for await (const frame of runAction({ vault: vaultOf(path), path: inVault(path), version: base.version, action, level, target }, controller.signal)) {
      if (frame.t === "start") update(id, { model: frame.model, effort: frame.effort, mode: frame.mode, level: frame.level });
      else if (frame.t === "text") update(id, (run) => ({ phase: run.phase === "stopped" ? run.phase : "writing", text: run.text + frame.d }));
      else if (frame.t === "done")
        return end(frame.stop === "refusal" ? { phase: "failed", stop: frame.stop, error: i18n.t("ai.result.refusal") } : { phase: "done", stop: frame.stop });
      else if (frame.t === "error") return end({ phase: "failed", error: i18n.t(`ai.result.errors.${frame.kind}`) });
    }
    // Ended without saying so: the connection went.
    end({ phase: "failed", error: i18n.t("ai.result.brokeOff") });
  } catch (e) {
    if (controller.signal.aborted) return;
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

export const openPicker = (path: string) => useAiRun.setState({ picking: path });
export const closePicker = () => useAiRun.setState({ picking: null });

/** Starts an action on the note as this app has it, and remembers its level (and target) as the server will. */
export function useStartRun() {
  const queryClient = useQueryClient();
  return useCallback(
    (path: string, action: AiAction, level: AiLevel, target: string | null = null) => {
      const note = queryClient.getQueryData<NoteView>(["note", path]);
      if (!note) return;
      remember(queryClient, action, level, target);
      void startRun(path, action, level, target, { version: note.version, content: note.content });
    },
    [queryClient],
  );
}
