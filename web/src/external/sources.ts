// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo } from "react";
import { useWikipediaAccount } from "../wikipedia/api";
import { useZoteroAccount } from "../zotero/api";

/** A source of external notes (external notes design §1). */
export type SourceId = "wikipedia" | "zotero";

/** Each source's name as people know it, the same in every language. */
export const sourceNames: Record<SourceId, string> = { wikipedia: "Wikipedia", zotero: "Zotero" };

/**
 * The sources this server offers, in the switch's order: what Add from… is shown for, where she may write (§5.1).
 * None until both are answered, so the switch and the source chosen don't change under her. `error`: why the server
 * couldn't be asked.
 */
export function useOfferedSources(): { sources: SourceId[]; error: unknown } {
  const wikipediaAccount = useWikipediaAccount();
  const zoteroAccount = useZoteroAccount();
  const answered = !wikipediaAccount.isPending && !zoteroAccount.isPending;
  const wikipedia = answered && wikipediaAccount.data?.offered === true;
  const zotero = answered && zoteroAccount.data?.offered === true;
  const sources = useMemo<SourceId[]>(() => [...(wikipedia ? ["wikipedia" as const] : []), ...(zotero ? ["zotero" as const] : [])], [wikipedia, zotero]);
  return { sources, error: wikipediaAccount.error ?? zoteroAccount.error };
}
