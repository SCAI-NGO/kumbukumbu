// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ComponentType } from "react";
import type { SourceId } from "./sources";
import WikipediaPane from "./WikipediaPane";
import ZoteroPane from "./ZoteroPane";

/**
 * What Add from… gives a source's pane: the folder it adds to, the field's text (the dialog's, so it stays when the
 * source switches), and `layer`, the dialog's backdrop, where a dialog the pane opens over it goes. `autoFocus`: the
 * field takes the focus, as it had it in the pane before the source switched by itself.
 */
export interface PaneProps {
  folder: string;
  text: string;
  onText(text: string): void;
  onClose(): void;
  autoFocus: boolean;
  layer: HTMLElement | null;
}

/** Each source's pane: its field, its results and its Add. */
export const panes: Record<SourceId, ComponentType<PaneProps>> = { wikipedia: WikipediaPane, zotero: ZoteroPane };
