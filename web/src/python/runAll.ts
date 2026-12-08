// SPDX-License-Identifier: AGPL-3.0-or-later
// Run all (Python read mode spec §4): the python blocks of each note shown in Read mode, which the note's bar and its
// menu run one after the other.
import { useSyncExternalStore } from "react";
import type { RunEnd } from "./PythonBar";

type Run = () => Promise<RunEnd>;

/** By note path: its blocks that can run now, by number. A note in two panes registers each block twice; the last counts. */
const blocks = new Map<string, Map<number, Run>>();
const going = new Set<string>();
/** By note path: its blocks whose kept output is out of date (kept output and runs spec §3), each by how many views say so. */
const stale = new Map<string, Map<number, number>>();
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

/** Says block `number` of the note at `path` has an out-of-date kept output, until the returned function takes it back. */
export function markStale(path: string, number: number): () => void {
  const note = stale.get(path) ?? new Map<number, number>();
  stale.set(path, note);
  note.set(number, (note.get(number) ?? 0) + 1);
  changed();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (note.get(number) ?? 1) - 1;
    if (left > 0) note.set(number, left);
    else note.delete(number);
    if (note.size === 0 && stale.get(path) === note) stale.delete(path);
    changed();
  };
}

/** The note's blocks that can run now and `only` lets through, in their order. */
const runnable = (path: string, only: (n: number) => boolean) => [...(blocks.get(path)?.keys() ?? [])].filter(only).sort((a, b) => a - b);

/**
 * Runs the note's blocks in their order (those `only` lets through), each once the one before has ended, as a reader
 * would press Run down the note; a block that fails or is stopped ends it, as the blocks after it usually need its
 * variables. Once at a time.
 */
async function runInOrder(path: string, only: (n: number) => boolean): Promise<void> {
  if (going.has(path)) return;
  going.add(path);
  changed();
  try {
    for (const number of runnable(path, only)) {
      const run = blocks.get(path)?.get(number);
      if (run && (await run()) !== "done") break;
    }
  } finally {
    going.delete(path);
    changed();
  }
}

/** Runs every block of the note (Python read mode spec §4). */
export const runAll = (path: string) => runInOrder(path, () => true);

/** Runs the blocks of the note whose kept output is out of date (kept output and runs spec §3); it doesn't keep. */
export const runOutOfDate = (path: string) => {
  const marked = new Set(stale.get(path)?.keys() ?? []);
  return runInOrder(path, (n) => marked.has(n));
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/**
 * How many of the note's blocks can run now (0 where none is shown in Read mode, or Python can't run), how many of
 * those have an out-of-date kept output, and whether Run all goes.
 */
export function useRunAll(path: string | null): { blocks: number; stale: number; going: boolean } {
  const snapshot = useSyncExternalStore(subscribe, () => {
    if (!path) return "0:0:false";
    const marked = stale.get(path);
    return `${blocks.get(path)?.size ?? 0}:${runnable(path, (n) => marked?.has(n) ?? false).length}:${going.has(path)}`;
  });
  const [count, old, isGoing] = snapshot.split(":");
  return { blocks: Number(count), stale: Number(old), going: isGoing === "true" };
}

/** By note path: each block's code, so a changed parameter knows the later blocks that read it (ADR 0141). */
const codes = new Map<string, Map<number, string>>();
/** By note path: the blocks a changed parameter above has put out of date, with the parameters' names, until they run. */
const changedAbove = new Map<string, Map<number, string>>();

/** Tells which code block `number` of the note at `path` runs, until the returned function takes it back. */
export function registerCode(path: string, number: number, code: string): () => void {
  const note = codes.get(path) ?? new Map<number, string>();
  codes.set(path, note);
  note.set(number, code);
  return () => {
    if (note.get(number) !== code) return;
    note.delete(number);
    if (note.size === 0 && codes.get(path) === note) codes.delete(path);
  };
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Says that `name`, a parameter of block `after`, changed: the later blocks whose code names it are out of date. */
export function paramChanged(path: string, after: number, name: string) {
  const reads = new RegExp(`(^|[^\\w.])${escapeRegex(name)}(?!\\w)`);
  const marked = changedAbove.get(path) ?? new Map<number, string>();
  for (const [number, code] of codes.get(path) ?? []) if (number > after && reads.test(code)) marked.set(number, name);
  if (marked.size > 0) changedAbove.set(path, marked);
  changed();
}

/** Block `number` ran again: what changed above it is in its output now. */
export function ranAgain(path: string, number: number) {
  const marked = changedAbove.get(path);
  if (!marked?.delete(number)) return;
  if (marked.size === 0) changedAbove.delete(path);
  changed();
}

/** The parameter above whose change put block `number` out of date, or null. */
export function useChangedAbove(path: string | null, number: number | null): string | null {
  return useSyncExternalStore(subscribe, () => (path && number !== null ? (changedAbove.get(path)?.get(number) ?? null) : null));
}
