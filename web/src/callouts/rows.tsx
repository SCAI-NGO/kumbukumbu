// SPDX-License-Identifier: AGPL-3.0-or-later
import { AlertTriangle, HelpCircle, Sparkles } from "lucide-react";
import type { NoteAt } from "../api/paths";
import type { DataItem } from "../components/list/items";
import { StatusPill } from "../components/list/ListRow";
import type { CalloutItem } from "./api";
import { discoveryKey } from "./choice";

/** The inbox's sections, in their order (UX package spec §11.12, P11). */
export const NEEDS_YOU = "Needs you";
export const DISCOVERED = "✦ Discovered for you";
export const FOR_REFERENCE = "For reference";
const SECTIONS = [NEEDS_YOU, DISCOVERED, FOR_REFERENCE];

/** A conflict copy as the Obsidian plugin names it: `<name> (conflict <device> 2026-10-27 10-15).md` (sync design §7). */
const conflictName = /^(.*) \(conflict .* (\d{4}-\d{2}-\d{2}) \d{2}-\d{2}\)\.md$/;

/** A conflict copy's callout: the plugin's `[!warning] Kumbu² conflict` in a note named as its copies are. */
export function conflictOf(c: CalloutItem): { original: string; name: string; date: string } | null {
  if (c.type !== "warning" || !c.title.startsWith("Kumbu² conflict")) return null;
  const segments = c.path.split("/");
  const m = conflictName.exec(segments.at(-1)!);
  if (!m) return null;
  return { original: [...segments.slice(0, -1), `${m[1]}.md`].join("/"), name: m[1], date: m[2] };
}

const isOpenQuestion = (c: CalloutItem) => c.type === "question" && c.fold !== "-";

/** The type as its chip names it: Sync conflict, Question, Warning, Answer, Discovery (the keyword stays `inferred`); any other as written. */
export function typeOf(c: CalloutItem): string {
  if (conflictOf(c)) return "Sync conflict";
  if (c.type === "inferred") return "Discovery";
  return c.type.charAt(0).toUpperCase() + c.type.slice(1);
}

const dots: Record<string, string> = {
  "Sync conflict": "bg-danger",
  Question: "bg-flag-blue",
  Warning: "bg-warning",
  Answer: "bg-success",
  Discovery: "bg-flag-purple",
};

/** A type chip's label: its colour dot, then its name. */
export function TypeLabel({ type }: { type: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={`size-2 flex-none rounded-full ${dots[type] ?? "bg-muted"}`} />
      {type}
    </span>
  );
}

/** A note's name and its folder within the vault: "Can · Work/Grill". */
const where = (path: string) => {
  const segments = path.split("/").slice(1);
  return { note: segments.at(-1)!.replace(/\.md$/, ""), folder: segments.slice(0, -1).join("/") };
};

/** What to ask an agent for, in words to copy into it. */
export function askFor(c: CalloutItem): string {
  const conflict = conflictOf(c);
  if (conflict) return `Merge the conflict copy ${c.path} into ${conflict.original}, then delete the copy.`;
  return `Answer the open question in ${c.path} at line ${c.line} with the answer-questions skill.`;
}

/** What needs the person and what was newly discovered for her, for the Me window's count. */
export function waiting(callouts: readonly CalloutItem[], seen: ReadonlySet<string>): { needs: number; discoveries: number } {
  return {
    needs: callouts.filter((c) => conflictOf(c) || isOpenQuestion(c)).length,
    discoveries: callouts.filter((c) => c.type === "inferred" && !seen.has(discoveryKey(c.path, c.heading ?? c.title))).length,
  };
}

export type Handlers = {
  href(path: string): string;
  /** Opens the note at the callout's line, in the window's place; `beside`, with another note in the right pane. */
  open(c: CalloutItem, beside?: string): void;
  ask(c: CalloutItem): void;
  seen: ReadonlySet<string>;
};

/**
 * The callouts as the inbox's rows (UX package spec §11.12): a conflict copy and an open question need the person; a
 * discovery stands under its hypothesis's heading, new until opened; everything else is for reference.
 */
export function calloutItems(callouts: readonly CalloutItem[], { href, open, ask, seen }: Handlers): DataItem[] {
  const items = callouts.map((c): DataItem => {
    const { note, folder } = where(c.path);
    const base = {
      id: `${c.path}:${c.line}`,
      tags: [typeOf(c)],
      href: { to: href(c.path), replace: true, state: { line: c.line } satisfies NoteAt },
      searchText: c.title,
    };
    const conflict = conflictOf(c);
    if (conflict)
      return {
        ...base,
        lead: <AlertTriangle size={20} strokeWidth={1.8} aria-hidden className="flex-none text-danger" />,
        title: conflict.name,
        meta: `${folder} · conflict copy ${conflict.date}`,
        group: NEEDS_YOU,
        // Kumbu² never resolves a conflict itself: the row goes when the copy does.
        primaryAction: { label: "Open both", now: true, onSelect: () => open(c, conflict.original) },
        badge: <AskButton onAsk={() => ask(c)} />,
      };
    if (c.type === "inferred") {
      const hypothesis = c.heading ?? c.title;
      const fresh = !seen.has(discoveryKey(c.path, hypothesis));
      return {
        ...base,
        lead: <Sparkles size={20} strokeWidth={1.8} aria-hidden className="flex-none text-flag-purple" />,
        title: hypothesis || "(no title)",
        meta: `in ${note} · ${folder}`,
        group: DISCOVERED,
        badge: fresh ? <StatusPill label="new" tone="neutral" /> : undefined,
        primaryAction: { label: "Open", onSelect: () => open(c) },
      };
    }
    const meta = `${note} · ${folder}${c.writer ? ` · ${c.writer}` : ""}`;
    if (isOpenQuestion(c))
      return {
        ...base,
        icon: HelpCircle,
        title: c.title || "(no title)",
        meta,
        group: NEEDS_YOU,
        badge: <StatusPill label="open" tone="neutral" />,
        primaryAction: { label: "Ask an agent…", now: true, onSelect: () => ask(c) },
      };
    return { ...base, title: c.title || "(no title)", meta, group: FOR_REFERENCE, primaryAction: { label: "Open", onSelect: () => open(c) } };
  });
  return items.sort((a, b) => SECTIONS.indexOf(a.group!) - SECTIONS.indexOf(b.group!));
}

function AskButton({ onAsk }: { onAsk(): void }) {
  return (
    <button type="button" onClick={onAsk} className="min-h-9 flex-none rounded-[8px] border border-line px-3 text-[0.875rem] font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
      Ask an agent…
    </button>
  );
}
