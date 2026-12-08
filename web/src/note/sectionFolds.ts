// SPDX-License-Identifier: AGPL-3.0-or-later
// Sections folded in Read mode (W7, ADR 0116): kept on this device per note, by each heading's level and text.
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { vaultOf } from "../api/paths";
import { keepsChoices } from "../state/deviceChoices";
import { outline, type Heading } from "./outline";

/**
 * Each heading's fold key by its line: its level and text, and its occurrence where both repeat (`2:Notes#2`), so a fold
 * holds while the lines above it change.
 */
export function foldKeys(headings: Heading[]): Map<number, string> {
  const seen = new Map<string, number>();
  return new Map(
    headings.map((h) => {
      const base = `${h.level}:${h.text}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return [h.line, n === 1 ? base : `${base}#${n}`];
    }),
  );
}

/** The keys of the sections that hold the heading at `line`: those to open so that it shows. */
export function foldsAround(headings: Heading[], line: number): string[] {
  const keys = foldKeys(headings);
  const at = headings.findIndex((h) => h.line === line);
  if (at < 0) return [];
  const around: string[] = [];
  let level = headings[at].level;
  for (let i = at - 1; i >= 0 && level > 1; i--) {
    if (headings[i].level < level) {
      around.push(keys.get(headings[i].line)!);
      level = headings[i].level;
    }
  }
  return around;
}

// In the shape of useDeviceState's keys, so a discreet vault keeps none and the session's end clears them (deviceChoices.ts).
const storageKey = (path: string) => `kumbu.query.fold:${path}`;
const memory = new Map<string, readonly string[]>();
const listeners = new Set<() => void>();
const none: readonly string[] = [];

function read(path: string): readonly string[] {
  const held = memory.get(path);
  if (held) return held;
  let stored: readonly string[] = none;
  try {
    const raw = localStorage.getItem(storageKey(path));
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((k) => typeof k === "string")) stored = parsed;
  } catch {
    // Storage blocked or the value unreadable: nothing folded.
  }
  memory.set(path, stored);
  return stored;
}

function write(path: string, keys: readonly string[]) {
  memory.set(path, keys);
  if (keepsChoices(vaultOf(path))) {
    try {
      if (keys.length === 0) localStorage.removeItem(storageKey(path));
      else localStorage.setItem(storageKey(path), JSON.stringify(keys));
    } catch {
      // Kept for this page only.
    }
  }
  listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Opens the sections around the heading at `line` of `body`, so that a jump to it lands on something shown. */
export function unfoldAround(path: string, body: string, line: number) {
  const open = new Set(foldsAround(outline(body), line));
  const folded = read(path);
  if (folded.some((k) => open.has(k))) write(path, folded.filter((k) => !open.has(k)));
}

/** The note's folded sections, shared by every view of it, and the press that folds or opens one. */
export function useFolds(path: string | undefined): { folded: ReadonlySet<string>; toggle(key: string): void } {
  const keys = useSyncExternalStore(subscribe, () => (path ? read(path) : none));
  const toggle = useCallback(
    (key: string) => {
      if (!path) return;
      const now = read(path);
      write(path, now.includes(key) ? now.filter((k) => k !== key) : [...now, key]);
    },
    [path],
  );
  const folded = useMemo(() => new Set(keys), [keys]);
  return { folded, toggle };
}

/** Forgets what this page holds, for tests. */
export function resetFolds() {
  memory.clear();
}

interface MdNode {
  type: string;
  depth?: number;
  children?: MdNode[];
  position?: { start: { line: number } };
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

/**
 * A remark plugin that gives each top-level heading its fold key and hides a folded one's section: what follows it up
 * to the next heading of its level or higher, wrapped in a `div` that stays in the page (its Python blocks still
 * register), hidden. A folded section inside a folded one stays folded. Run last: the blocks inside are numbered already.
 */
export function remarkFoldSections({ folded }: { folded: ReadonlySet<string> | null }) {
  return (tree: MdNode, file: { value: unknown }) => {
    if (!folded || !tree.children) return;
    const keys = foldKeys(outline(String(file.value)));
    const fold = (nodes: MdNode[]): MdNode[] => {
      const out: MdNode[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        out.push(node);
        const key = node.type === "heading" && node.position ? keys.get(node.position.start.line) : undefined;
        if (key === undefined) continue;
        const shut = folded.has(key);
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataFold: key, ...(shut ? { dataFolded: true } : {}) } };
        if (!shut) continue;
        let end = i + 1;
        while (end < nodes.length && !(nodes[end].type === "heading" && (nodes[end].depth ?? 6) <= (node.depth ?? 1))) end++;
        if (end > i + 1) out.push({ type: "foldedSection", data: { hName: "div", hProperties: { dataFoldedSection: key } }, children: fold(nodes.slice(i + 1, end)) });
        i = end - 1;
      }
      return out;
    };
    tree.children = fold(tree.children);
  };
}
