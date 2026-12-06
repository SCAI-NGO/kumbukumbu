// SPDX-License-Identifier: AGPL-3.0-or-later
// Run all (Python read mode spec §4): the python blocks of each note shown in Read mode, which the note's bar and its
// menu run one after the other.
import { useSyncExternalStore } from "react";
import type { RunEnd } from "./PythonBar";

type Run = () => Promise<RunEnd>;

/** By note path: its blocks that can run now, by number. A note in two panes registers each block twice; the last counts. */
const blocks = new Map<string, Map<number, Run>>();
const going = new Set<string>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Offers block `number` of the note at `path` to Run all, until the returned function takes it back. */
export function registerBlock(path: string, number: number, run: Run): () => void {
  const note = blocks.get(path) ?? new Map<number, Run>();
  blocks.set(path, note);
  note.set(number, run);
  changed();
  return () => {
    if (note.get(number) !== run) return;
    note.delete(number);
    if (note.size === 0 && blocks.get(path) === note) blocks.delete(path);
    changed();
  };
}

/**
 * Runs the note's blocks in their order, each once the one before has ended, as a reader would press Run down the
 * note; a block that fails or is stopped ends it, as the blocks after it usually need its variables. Once at a time.
 */
export async function runAll(path: string): Promise<void> {
  if (going.has(path)) return;
  going.add(path);
  changed();
  try {
    for (const number of [...(blocks.get(path)?.keys() ?? [])].sort((a, b) => a - b)) {
      const run = blocks.get(path)?.get(number);
      if (run && (await run()) !== "done") break;
    }
  } finally {
    going.delete(path);
    changed();
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** How many of the note's blocks can run now (0 where none is shown in Read mode, or Python can't run), and whether Run all goes. */
export function useRunAll(path: string | null): { blocks: number; going: boolean } {
  const snapshot = useSyncExternalStore(subscribe, () => (path ? `${blocks.get(path)?.size ?? 0}:${going.has(path)}` : "0:false"));
  const [count, isGoing] = snapshot.split(":");
  return { blocks: Number(count), going: isGoing === "true" };
}
