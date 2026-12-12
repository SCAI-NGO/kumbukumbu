// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, call } from "../api/client";
import type { components } from "../api/schema";

/** One item found (or a page without one), in her languages first; `already`: the path of her article of it. */
export type SearchRow = components["schemas"]["SearchRow"];
/** What became of one input: the note's path, or why nothing was written. */
export type AddOutcome = components["schemas"]["AddOutcome"];
/** Her Wikipedia languages in her order (null until she chooses), every code there is, and whether she may use Wikipedia. */
export type WikipediaAccount = components["schemas"]["WikipediaLanguagesView"];

/** Shared with the New vault dialog, which asks whether she may make a Wikipedia vault. */
const accountKey = ["wikipedia-account"];

export const useWikipediaAccount = () => useQuery({ queryKey: accountKey, queryFn: () => call(api.GET("/api/account/wikipedia")), staleTime: 60_000 });

/** Her languages are account-wide (mount vaults design §4.2): saved on the server, never on this device. */
export function useSetWikipediaLanguages() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (languages: string[]) => call(api.PUT("/api/account/wikipedia", { body: { languages } })),
    onSuccess: (view) => queryClient.setQueryData(accountKey, view),
  });
}

/** Wikipedia's hits for `q` in `languages` (the key only: the server reads her saved ones). Not retried: a 429 says when. */
export const useWikipediaSearch = (q: string, languages: string[] | null, enabled: boolean) =>
  useQuery({
    queryKey: ["wikipedia-search", languages, q],
    queryFn: () => call(api.GET("/api/wikipedia/search", { params: { query: { q } } })),
    enabled: enabled && languages !== null && q !== "",
    staleTime: 60_000,
    retry: false,
  });

/** A disambiguation page's meanings, as rows of their own. */
export const meaningsOf = (lang: string, title: string) => call(api.GET("/api/wikipedia/meanings", { params: { query: { lang, title } } }));

export function useAddArticles() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ inputs, folder }: { inputs: string[]; folder: string }) => call(api.POST("/api/wikipedia/articles", { body: { inputs, folder } })),
    onSuccess: (_, { folder }) => {
      void queryClient.invalidateQueries({ queryKey: ["tree", folder.split("/")[1]] });
      void queryClient.invalidateQueries({ queryKey: ["wikipedia-search"] });
    },
  });
}
