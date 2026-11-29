// SPDX-License-Identifier: AGPL-3.0-or-later
// A vault's queries as `query ls` lists them (spec 5.7): what search, the palette, the tree and the graph find them by.
import { createContext, useContext } from "react";

/** A query of a vault: a note with `type: query` or a `.base` file. */
export type ListedQuery = {
  /** In the app's form, the vault first: `/Work/Queries/Due.md`. */
  readonly path: string;
  readonly title: string;
  /** The first sentence of its prose; null for a `.base` file or a note without prose. */
  readonly sentence: string | null;
  readonly params: ReadonlyArray<{ readonly name: string; readonly type: string; readonly required: boolean }>;
};

/**
 * Where the list comes from: a hook, the queries of the vaults given, each vault's in path order, in the vaults' order;
 * null while none is known. A vault whose list is unknown or unavailable adds nothing.
 */
export type QueryListPort = { use(vaults: readonly string[]): readonly ListedQuery[] | null };

export const QueryListContext = createContext<QueryListPort>({ use: () => null });
export const useQueryList = (vaults: readonly string[]) => useContext(QueryListContext).use(vaults);

/** Whether a path is a query by its name alone: a `.base` file is one whether or not the list is known yet. */
export const isBaseFile = (path: string) => path.toLowerCase().endsWith(".base");
