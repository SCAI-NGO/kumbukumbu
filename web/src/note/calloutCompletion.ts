// SPDX-License-Identifier: AGPL-3.0-or-later
import { calloutTypes } from "./callouts";
import { fenceMarker } from "./outline";
import type { Edit } from "./textEdit";

/** A callout's type being typed: where it starts (just after `[!`) and what is typed of it. */
export type CalloutQuery = { start: number; query: string };

/**
 * The callout type the caret is in, if any: a `[!` right after the quote marks that open the caret's line, followed
 * by the letters of a type up to the caret. None in a fenced code block.
 */
export function calloutQuery(value: string, caret: number): CalloutQuery | null {
  const lineStart = value.lastIndexOf("\n", caret - 1) + 1;
  const match = /^((?:[ \t]*>)+[ \t]*\[!)([\w-]*)$/.exec(value.slice(lineStart, caret));
  if (!match) return null;
  let fence: string | null = null;
  for (const line of value.slice(0, lineStart).split("\n")) {
    const marker = fenceMarker(line, fence);
    if (marker) fence = fence === null ? marker : null;
  }
  return fence === null ? { start: lineStart + match[1].length, query: match[2] } : null;
}

/** How well a name answers the query: 0 when it starts with it, 1 when it holds it, 2 when it holds its letters in
 * order from its first, null when not. */
function score(name: string, query: string): 0 | 1 | 2 | null {
  if (name.startsWith(query)) return 0;
  if (name.includes(query)) return 1;
  if (name[0] !== query[0]) return null;
  let at = 0;
  for (const c of name) if (c === query[at]) at++;
  return at === query.length ? 2 : null;
}

/** A type the list offers, with the alias it was found by, if it was. */
export type CalloutOption = { type: string; aliases: readonly string[]; alias?: string };

/**
 * The callout types that answer what is typed, by name or alias, ignoring case: those it starts first, then those
 * that hold it, then those that hold its letters in order; among equals the recently used first, then Obsidian's order.
 */
export function rankCallouts(query: string, recent: readonly string[]): CalloutOption[] {
  const q = query.toLowerCase();
  const rank = (type: string) => {
    const at = recent.indexOf(type);
    return at < 0 ? recent.length : at;
  };
  return calloutTypes
    .flatMap(({ type, aliases }, order) => {
      if (q === "") return [{ option: { type, aliases }, best: 0, order }];
      const found = [type, ...aliases].map((name) => ({ name, s: score(name, q) })).filter((f) => f.s !== null);
      if (found.length === 0) return [];
      const best = found.reduce((a, b) => (b.s! < a.s! ? b : a));
      return [{ option: { type, aliases, ...(best.name !== type ? { alias: best.name } : {}) }, best: best.s!, order }];
    })
    .sort((a, b) => a.best - b.best || rank(a.option.type) - rank(b.option.type) || a.order - b.order)
    .map((r) => r.option);
}

/** The picked type written in, with its `]` and a space for the title; a type already there is replaced up to its
 * `]`, which stays with the title after it. */
export function completeCallout(value: string, caret: number, at: CalloutQuery, type: string): Edit {
  let end = caret;
  while (end < value.length && /[\w-]/.test(value[end])) end++;
  const closed = value[end] === "]";
  const text = closed ? `${type}]` : `${type}] `;
  if (closed) end++;
  const caretAt = at.start + text.length + (closed && value[end] === " " ? 1 : 0);
  return { start: at.start, end, text, selStart: caretAt, selEnd: caretAt };
}

const key = "kumbu.recentCallouts";

/** The callout types picked last on this device, newest first. */
export function recentCallouts(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(kept) ? kept.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

/** Keeps `type` as the newest of the five types picked last. */
export function rememberCallout(type: string) {
  try {
    localStorage.setItem(key, JSON.stringify([type, ...recentCallouts().filter((t) => t !== type)].slice(0, 5)));
  } catch {
    // Without storage, the list just has no recent types.
  }
}
