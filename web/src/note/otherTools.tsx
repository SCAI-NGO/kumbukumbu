// SPDX-License-Identifier: AGPL-3.0-or-later
// Other tools' blocks, shown kindly and never run (W13, ADR 0117): an imported Obsidian vault never looks broken.
import { ChevronRight, Puzzle } from "lucide-react";
import { useTranslation } from "react-i18next";

/** The plugins whose blocks are named: Obsidian's Dataview and Tasks. */
export type OtherTool = "dataview" | "dataviewjs" | "tasks";

const fences: Record<string, OtherTool> = { dataview: "dataview", dataviewjs: "dataviewjs", tasks: "tasks" };

/** The tool a fence's language names, if it is another tool's block. */
export const otherToolOf = (language: string | null | undefined): OtherTool | null => {
  const key = (language ?? "").trim().toLowerCase();
  return Object.hasOwn(fences, key) ? fences[key] : null;
};

/** A Dataview query that lists notes (`TABLE …`, `LIST …`), which Kumbu²'s queries do too. */
export const listsNotes = (source: string) => /^\s*(TABLE|LIST)\b/i.test(source);

/** A note drawn with Obsidian's Excalidraw plugin, by its name. */
export const isExcalidraw = (path: string) => /\.excalidraw\.md$/i.test(path);

const cardClass = "my-3 rounded-[10px] border border-dashed border-line bg-surface px-3.5 py-2.5 text-[0.875em] text-muted";

/** A calm card for another tool's block: whose it is, that it isn't run here, and its source folded. */
export function OtherToolBlock({ lines, tool, source }: { lines: Record<string, unknown>; tool: OtherTool; source: string }) {
  const { t } = useTranslation();
  return (
    <section {...lines} aria-label={t(`note.otherTools.${tool}`)} data-other-tool={tool} className={cardClass}>
      <p className="flex items-center gap-2 font-medium text-text-body">
        <Puzzle size={16} strokeWidth={1.9} aria-hidden className="flex-none text-dim" />
        {t(`note.otherTools.${tool}`)}
      </p>
      <p className="mt-1">{t("note.otherTools.notRun")}</p>
      {tool === "dataview" && listsNotes(source) && <p className="mt-1">{t("note.otherTools.queries")}</p>}
      <details className="mt-1.5 [&[open]_.k-fold]:rotate-90">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-[6px] focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
          <ChevronRight size={14} aria-hidden className="k-fold flex-none transition-transform" />
          {t("note.otherTools.source")}
        </summary>
        <pre className="mt-1 overflow-x-auto font-mono text-[0.875em] leading-[1.6] text-text-body">
          <code>{source}</code>
        </pre>
      </details>
    </section>
  );
}

/** The card above a note drawn with Excalidraw: its text shows, its drawing doesn't. */
export function ExcalidrawCard() {
  const { t } = useTranslation();
  return (
    <p role="note" className={`${cardClass} flex items-start gap-2`}>
      <Puzzle size={16} strokeWidth={1.9} aria-hidden className="mt-0.5 flex-none text-dim" />
      <span>{t("note.otherTools.excalidraw")}</span>
    </p>
  );
}

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

const templaterTag = /<%[\s\S]*?%>/g;

/** A remark plugin that marks Templater's `<% … %>` in the text as a chip (code is never text, so code keeps it as written). */
export function remarkTemplater() {
  return (tree: MdNode) => {
    const walk = (node: MdNode) => {
      if (!node.children) return;
      node.children = node.children.flatMap((child): MdNode[] => {
        if (child.type !== "text" || !child.value?.includes("<%")) {
          walk(child);
          return [child];
        }
        const out: MdNode[] = [];
        let last = 0;
        for (const m of child.value.matchAll(templaterTag)) {
          if (m.index > last) out.push({ type: "text", value: child.value.slice(last, m.index) });
          out.push({ type: "templater", data: { hName: "span", hProperties: { dataTemplater: true } }, children: [{ type: "text", value: m[0] }] });
          last = m.index + m[0].length;
        }
        if (out.length === 0) return [child];
        if (last < child.value.length) out.push({ type: "text", value: child.value.slice(last) });
        return out;
      });
    };
    walk(tree);
  };
}
