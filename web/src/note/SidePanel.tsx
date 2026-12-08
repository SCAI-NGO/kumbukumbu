// SPDX-License-Identifier: AGPL-3.0-or-later
import { flushSync } from "react-dom";
import { useDeferredValue, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { sidePanelPane, usePaneWidth } from "../hooks/usePaneWidth";
import { useTranslation } from "react-i18next";
import { useSidePanelTab, type SidePanelTab } from "../hooks/useSidePanel";
import ResizeHandle from "../shell/ResizeHandle";
import BacklinksList from "./BacklinksList";
import { OutlineList } from "./NoteTools";
import { outline } from "./outline";
import { foldKeys, unfoldAround, useFolds } from "./sectionFolds";
import { splitFrontmatter } from "./properties";

const tabs: { id: SidePanelTab }[] = [{ id: "links" }, { id: "outline" }];

const tabClass = (on: boolean) =>
  `flex min-h-11 flex-1 items-center justify-center rounded-[10px] px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent ${on ? "bg-accent text-on-accent" : "text-text-body"}`;

/** The panel's id, for its toggle in the top bar. */
export const sidePanelId = "side-panel";

/**
 * Beside the note on wide windows: its links (what links here, unlinked mentions) and its outline, a tab each, the
 * last one chosen remembered, its width dragged at its left edge. `text` is the note as it stands (the editor's while writing), `currentLine` the
 * 1-based source line the reader is at: the last heading at or above it is marked. `hidden` while collapsed.
 */
export default function SidePanel({
  path,
  text,
  currentLine,
  onJump,
  hidden = false,
}: {
  path: string;
  text: string;
  currentLine: number;
  onJump(line: number): void;
  hidden?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [tab, setTab] = useSidePanelTab();
  const refs = useRef<Partial<Record<SidePanelTab, HTMLButtonElement | null>>>({});
  // Deferred, so a long note's outline never holds up typing.
  const deferred = useDeferredValue(text);
  const headings = useMemo(() => (tab === "outline" ? outline(splitFrontmatter(deferred).body) : []), [tab, deferred]);
  // Folded sections show folded here (W7); a jump into one opens the sections around its heading first.
  const { folded } = useFolds(path);
  const foldedLines = useMemo(() => new Set([...foldKeys(headings)].filter(([, key]) => folded.has(key)).map(([line]) => line)), [headings, folded]);
  const jump = (line: number) => {
    flushSync(() => unfoldAround(path, splitFrontmatter(text).body, line));
    onJump(line);
  };
  const current = headings.findLast((h) => h.line <= currentLine)?.line;
  const pane = usePaneWidth(sidePanelPane);
  const [resizing, setResizing] = useState(false);

  const index = tabs.findIndex((s) => s.id === tab);
  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    setTab(next.id);
    refs.current[next.id]?.focus();
  };

  return (
    <aside
      id={sidePanelId}
      aria-label={t("note.sidePanel.label")}
      hidden={hidden}
      style={{ "--side-panel-width": `${pane.width}px` } as CSSProperties}
      className={`relative flex w-(--side-panel-width) flex-none flex-col border-l border-line bg-surface ${resizing ? "select-none" : ""}`}
    >
      <ResizeHandle pane={pane} edge="left" label={t("note.sidePanel.resize")} onDragging={setResizing} />
      <div role="tablist" onKeyDown={onKeyDown} className="m-3 flex flex-none gap-1 rounded-[12px] border border-line p-1">
        {tabs.map((s) => (
          <button
            key={s.id}
            ref={(el) => {
              refs.current[s.id] = el;
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${s.id}`}
            aria-selected={s.id === tab}
            aria-controls={s.id === tab ? `${id}-panel` : undefined}
            tabIndex={s.id === tab ? 0 : -1}
            onClick={() => setTab(s.id)}
            className={tabClass(s.id === tab)}
          >
            {t(`note.sidePanel.${s.id}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${tab}`} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {tab === "links" ? (
          <div className="px-[1.125rem] pb-4">
            <BacklinksList path={path} panel />
          </div>
        ) : (
          <OutlineList headings={headings} current={current} folded={foldedLines} onJump={jump} />
        )}
      </div>
    </aside>
  );
}
