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

/** Where the list comes from: a hook, the vault's queries in path order, or null while unknown or unavailable. */
export type QueryListPort = { use(vault: string): readonly ListedQuery[] | null };

export const QueryListContext = createContext<QueryListPort>({ use: () => null });
export const useQueryList = (vault: string) => useContext(QueryListContext).use(vault);

/** Whether a path is a query by its name alone: a `.base` file is one whether or not the list is known yet. */
export const isBaseFile = (path: string) => path.toLowerCase().endsWith(".base");
