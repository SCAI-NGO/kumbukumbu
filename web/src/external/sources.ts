// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo } from "react";
import { useWikipediaAccount } from "../wikipedia/api";

/** A source of external notes (external notes design §1): Wikipedia now, Zotero later. */
export type SourceId = "wikipedia" | "zotero";

/** Each source's name as people know it, the same in every language. */
export const sourceNames: Record<SourceId, string> = { wikipedia: "Wikipedia", zotero: "Zotero" };

/**
 * The sources this server offers, in the switch's order: what Add from… is shown for, where she may write (§5.1).
 * `error`: why the server couldn't be asked.
 */
export function useOfferedSources(): { sources: SourceId[]; error: unknown } {
  const account = useWikipediaAccount();
  const wikipedia = account.data?.offered === true;
  const sources = useMemo<SourceId[]>(() => (wikipedia ? ["wikipedia"] : []), [wikipedia]);
  return { sources, error: account.error };
}
