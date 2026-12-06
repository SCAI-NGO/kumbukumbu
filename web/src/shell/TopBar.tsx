// SPDX-License-Identifier: AGPL-3.0-or-later
import { ListTree, PanelLeft, PanelRight, Star, Waypoints } from "lucide-react";
import { crumbOf, titleOf } from "../api/paths";
import { graphColumnId } from "../graph/GraphColumn";
import { useDesktop } from "../hooks/useDesktop";
import { sidePanelId } from "../note/SidePanel";
import { isMac } from "../palette/usePaletteShortcut";
import { useEditor } from "../state/editor";
import ModeToggle from "./ModeToggle";
import { sidebarId } from "./TreeDrawer";

/** The id of the docked sidebar's toggle, which takes the focus when the shortcut hides the tree it was in. */
export const sidebarToggleId = "file-tree-toggle";
/** The side panel's toggle, likewise. */
export const sidePanelToggleId = "side-panel-toggle";
/** The graph column's toggle, likewise. */
export const graphToggleId = "graph-column-toggle";

/**
 * Orientation: the tree button, where the note is and its title (a tap opens the tree), the palette's star, its outline, and Read / Write.
 * Write only where the caller may change the note (`writable`); `refusal` says why not. With `sidebar` (desktop widths), the tree button collapses and expands the docked sidebar instead of opening the drawer.
 * With `sidePanel` (wide windows, a note open), the panel's toggle comes last in the bar, and the outline is in the panel instead of the top bar.
 * With `graph`, the graph's button comes after it: the column's toggle where the column fits, else (`dialog`) the button
 * that opens the graph's dialog. On a phone the caller offers it in read mode only, and it sits beside the outline.
 */
export default function TopBar({
  path,
  view = null,
  writable,
  refusal,
  sidebar,
  sidePanel = null,
  graph = null,
}: {
  path: string | null;
  /** A vault's view in the editor area instead of a note: the bar names it under its vault. */
  view?: { vault: string; label: string } | null;
  writable: boolean;
  refusal?: string | null;
  sidebar: { expanded: boolean; toggle(): void } | null;
  sidePanel?: { expanded: boolean; toggle(): void } | null;
  graph?: { expanded: boolean; toggle(): void; dialog: boolean } | null;
}) {
  const openTree = () => useEditor.getState().setOverlay("tree");
  const mode = useEditor((s) => s.mode);
  const phone = !useDesktop();
  const palette = `Favourites and commands (${isMac() ? "⌘P" : "Ctrl+P"})`;
  const buttonClass = "flex size-11 flex-none items-center justify-center rounded-[10px] text-text-body focus-visible:outline-2 focus-visible:outline-accent";
  const graphButton = graph && (
    <button
      id={graphToggleId}
      type="button"
      aria-label="Graph"
      aria-haspopup={graph.dialog ? "dialog" : undefined}
      aria-expanded={graph.dialog ? undefined : graph.expanded}
      aria-controls={graph.dialog ? undefined : graphColumnId}
      aria-keyshortcuts="Control+Shift+G Meta+Shift+G"
      title={`${graph.dialog || !graph.expanded ? "Show" : "Hide"} the graph (Ctrl+Shift+G or ⌘⇧G)`}
      onClick={graph.toggle}
      className={buttonClass}
    >
      <Waypoints size={22} strokeWidth={1.8} aria-hidden />
    </button>
  );
  return (
    <header className="flex min-h-16 flex-none items-center gap-1 border-b border-line py-2.5 pr-3 pl-1.5">
      {sidebar ? (
        <button
          id={sidebarToggleId}
          type="button"
          data-window-return
          aria-label="File tree"
          aria-expanded={sidebar.expanded}
          aria-controls={sidebarId}
          aria-keyshortcuts={"Control+\\ Meta+\\"}
          title={`${sidebar.expanded ? "Hide" : "Show"} the file tree (Ctrl+\\ or ⌘\\)`}
          onClick={sidebar.toggle}
          className={buttonClass}
        >
          <PanelLeft size={22} strokeWidth={1.8} aria-hidden />
        </button>
      ) : (
        <button type="button" aria-label="Open file tree" data-window-return onClick={openTree} className={buttonClass}>
          <PanelLeft size={22} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      <button
        type="button"
        aria-label={path ? "Show this note in the file tree" : "Show the file tree"}
        onClick={openTree}
        className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center text-left focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="max-w-full truncate font-mono text-[11px] text-dim">{path ? crumbOf(path) : (view?.vault ?? "Kumbu²")}</span>
        <span className="max-w-full truncate font-medium text-text">{path ? titleOf(path) : (view?.label ?? "Vaults")}</span>
      </button>
      {/* Favourites are what the palette shows first. */}
      <button
        type="button"
        aria-label={palette}
        title={palette}
        aria-haspopup="dialog"
        aria-keyshortcuts={isMac() ? "Meta+P" : "Control+P"}
        onClick={() => useEditor.getState().setOverlay("palette")}
        className={buttonClass}
      >
        <Star size={21} strokeWidth={1.8} aria-hidden />
      </button>
      {path && mode === "read" && !sidePanel && (
        <button
          type="button"
          aria-label="Outline"
          aria-haspopup="dialog"
          onClick={() => useEditor.getState().setNoteTool("outline")}
          className={buttonClass}
        >
          <ListTree size={21} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {phone && graphButton}
      {path && <ModeToggle writable={writable} refusal={refusal} />}
      {sidePanel && (
        <button
          id={sidePanelToggleId}
          type="button"
          aria-label="Side panel"
          aria-expanded={sidePanel.expanded}
          aria-controls={sidePanelId}
          aria-keyshortcuts={"Control+Shift+\\ Meta+Shift+\\"}
          title={`${sidePanel.expanded ? "Hide" : "Show"} the side panel (Ctrl+Shift+\\ or ⌘⇧\\)`}
          onClick={sidePanel.toggle}
          className={buttonClass}
        >
          <PanelRight size={22} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {!phone && graphButton}
    </header>
  );
}
