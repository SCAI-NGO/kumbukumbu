// SPDX-License-Identifier: AGPL-3.0-or-later
import { create } from "zustand";
import { splitFrontmatter } from "../note/properties";

/** The note whose hand-off dialog is open, and the task it suggests for a note without one. */
type HandoffDialog = { path: string | null; suggestion?: string };

export const useHandoffDialog = create<HandoffDialog>(() => ({ path: null }));

/**
 * Opens the hand-off dialog for the note at `path` (ADR 0100), from anywhere: the shell renders it. `suggestion` fills
 * the task of a note that has none yet, as dictation offers "clean up this transcript"; a task the note has wins.
 */
export function openHandoff(path: string, suggestion?: string) {
  useHandoffDialog.setState({ path, suggestion });
}

export function closeHandoff() {
  useHandoffDialog.setState({ path: null, suggestion: undefined });
}

/** Whether a note can be handed off: a Markdown note, not the board's definition (a board's cards are its own notes). */
export const handoffable = (path: string) => path.toLowerCase().endsWith(".md") && !/^\/[^/]+\/Board\/Board\.md$/.test(path);

export type HandoffState = "none" | "open" | "done";

/** The note's hand-off as its frontmatter says, for the note bar's button: a `handoff` key, done once `handoff_done` is there too. */
export function handoffState(text: string | undefined): HandoffState {
  const frontmatter = text === undefined ? null : splitFrontmatter(text).frontmatter;
  if (!frontmatter) return "none";
  const has = (key: string) => new RegExp(`^["']?${key}["']?[ \\t]*:[ \\t]*\\S`, "m").test(frontmatter);
  return !has("handoff") ? "none" : has("handoff_done") ? "done" : "open";
}
