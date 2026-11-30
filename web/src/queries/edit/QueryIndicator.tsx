// SPDX-License-Identifier: AGPL-3.0-or-later
// The query note's indicator in its bar (spec G1, Q5): QueryInfo, read from the note as the bar's pane has it.
import { useMemo } from "react";
import { useBacklinks, useNote } from "../../api/notes";
import { titleOf } from "../../api/paths";
import { useDesktop } from "../../hooks/useDesktop";
import { readQuery } from "../noteQuery";
import QueryInfo from "../QueryInfo";
import { baseBlocks } from "./baseYaml";

type Backlink = { path: string; text: string };

const embed = /!\[\[([^\]|#]+)/g;

/** How many notes embed the note at `path` (Q5): a backlink whose line has `![[…]]` naming it, each note once. */
export function embedsIn(path: string, backlinks: readonly Backlink[]): number {
  const title = titleOf(path).toLowerCase();
  const names = (text: string) => [...text.matchAll(embed)].map((m) => titleOf(m[1]!.trim()).toLowerCase());
  return new Set(backlinks.filter((b) => names(b.text).includes(title)).map((b) => b.path)).size;
}

/** The note's query shape and whether it has a base block to edit, once it is read; null before. */
export function useQueryShape(path: string) {
  const note = useNote(path, { refetchOnMount: false });
  const content = note.data?.content;
  return useMemo(() => (content === undefined ? null : { ...readQuery(path, content), blocks: baseBlocks(content).length }), [path, content]);
}

export default function QueryIndicator(props: { path: string; params: Parameters<typeof QueryInfo>[0]["params"]; onEdit?(): void; onEditQuery?(): void }) {
  const backlinks = useBacklinks(props.path);
  const compact = !useDesktop();
  return <QueryInfo params={props.params} compact={compact} usedIn={backlinks.data ? embedsIn(props.path, backlinks.data) : null} onEdit={props.onEdit} onEditQuery={props.onEditQuery} />;
}
