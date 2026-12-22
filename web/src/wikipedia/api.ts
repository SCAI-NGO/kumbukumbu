// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, call, HttpError } from "../api/client";
import { folderOf, inVault, titleOf, vaultOf } from "../api/paths";
import type { components } from "../api/schema";
import { i18n } from "../i18n/i18n";
import { MAX_NAME } from "../note/nameFromHeading";
import { markdownLinkText } from "../shell/copyItems";

/** One item found (or a page without one), in her languages first; `already`: the path of her article of it. */
export type SearchRow = components["schemas"]["SearchRow"];
/** What became of one input: the note's path, or why nothing was written. */
export type AddOutcome = components["schemas"]["AddOutcome"];
/** Her Wikipedia languages in her order (null until she chooses), every code there is, and whether the server offers Wikipedia. */
export type WikipediaAccount = components["schemas"]["WikipediaLanguagesView"];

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

/**
 * Wikipedia's hits for `q` in `languages` (the key only: the server reads her saved ones), each item's `already` the
 * article of it in `folder`'s vault. Not retried: a 429 says when.
 */
export const useWikipediaSearch = (q: string, languages: string[] | null, folder: string, enabled: boolean) =>
  useQuery({
    queryKey: ["wikipedia-search", languages, folder, q],
    queryFn: ({ signal }) => call(api.GET("/api/wikipedia/search", { params: { query: { q, folder } }, signal })),
    enabled: enabled && languages !== null && q !== "",
    staleTime: 60_000,
    retry: false,
  });

/** A disambiguation page's meanings, as rows of their own, `already` as in the search. */
export const meaningsOf = (lang: string, title: string, folder: string) => call(api.GET("/api/wikipedia/meanings", { params: { query: { lang, title, folder } } }));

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

/** An article's languages, what Wikipedia has newer, and each stored language's title, time and address (§6, §7.3). */
export type ArticleState = components["schemas"]["ArticleState"];

/**
 * Asked once as the article opens (§6): the server asks Wikipedia at most once an hour for it. Not again on focus or
 * reconnecting, and not retried: a 429 says when. Offline it isn't asked; what was read stays shown.
 */
export const useArticleState = (path: string, enabled: boolean) =>
  useQuery({
    queryKey: ["wikipedia-state", path],
    queryFn: () => call(api.GET("/api/wikipedia/state", { params: { query: { path } } })),
    enabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

/** The article's text in another of its stored languages, for this view only: nothing is written. `write`: the note's
 * version and when it was written, as an update of that language alone leaves the version, the shown text's hash, as it was.
 * Until the text of a later write is in, the one before stays on screen. */
export const useArticleText = (path: string, lang: string | null, write: string | undefined) =>
  useQuery({
    queryKey: ["wikipedia-text", path, lang, write],
    queryFn: () => call(api.GET("/api/wikipedia/text", { params: { query: { path, lang: lang! } } })),
    enabled: lang !== null && write !== undefined,
    placeholderData: (before, query) => (query?.queryKey[1] === path && query.queryKey[2] === lang ? before : undefined),
    staleTime: Infinity,
    retry: false,
  });

/** Updates one article from Wikipedia; its note and its state are read again after. */
export function useUpdateArticle(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.POST("/api/wikipedia/update", { body: { path } })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["note", path], exact: true });
      void queryClient.invalidateQueries({ queryKey: ["wikipedia-state", path] });
      void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(path)] });
    },
  });
}

/**
 * Makes `language`, one of its stored languages, the article's main one (external notes design §4): the note's content
 * is composed again from what is stored, nothing fetched. Pending until the note and its state are read again, so the
 * view doesn't show the old content as the new main language for a moment.
 */
export function useSetMain(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (language: string) => call(api.POST("/api/wikipedia/main", { body: { path, language } })),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["note", path], exact: true }),
        queryClient.invalidateQueries({ queryKey: ["wikipedia-state", path] }),
      ]),
  });
}

/** Updates every article in `folder` or below it, a vault's top for all of the vault (§6): an outcome each. Not retried: a 429 says when. */
export function useUpdateAllArticles(folder: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.POST("/api/wikipedia/update", { body: { folder } })),
    onSuccess: (outcomes) => {
      for (const { path, refusal, unchanged } of outcomes) {
        if (path === null || refusal !== null || unchanged) continue;
        void queryClient.invalidateQueries({ queryKey: ["note", path], exact: true });
        void queryClient.invalidateQueries({ queryKey: ["wikipedia-state", path] });
      }
      void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(folder)] });
    },
  });
}

const ABOUT = "About ";

/**
 * Where the `n`th note about the article goes, beside it: `About Schiller.md`, then `About Schiller 2.md`, as copies
 * are numbered (`copyName`). The title is cut before the number so the name stays within what the server allows.
 */
export function aboutPath(article: string, n: number): string {
  const suffix = n > 1 ? ` ${n}` : "";
  const room = Math.max(MAX_NAME - ABOUT.length - suffix.length, 1);
  const cut = [...titleOf(article)].slice(0, room).join("").replace(/[. ]+$/, "");
  return `${folderOf(article)}/${ABOUT}${cut}${suffix}.md`;
}

/**
 * Write about this (§7.4): her own note beside the article, its heading linking it, as any new note is written (a PUT
 * without a version only creates: a 409 is a note of that name, and the next number is tried, up to 99, as Duplicate
 * does). Answers its path.
 */
export function useWriteAbout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (article: string) => {
      const content = `# About ${markdownLinkText(article)}\n`;
      for (let n = 1; ; n++) {
        const path = aboutPath(article, n);
        try {
          return (await call(api.PUT("/api/notes/{vault}/{path}", { params: { path: { vault: vaultOf(path), path: inVault(path) } }, body: { content } }))).path;
        } catch (e) {
          if (!(e instanceof HttpError && e.status === 409)) throw e;
          if (n === 99) throw new HttpError(409, i18n.t("wikipedia.article.tooMany", { name: titleOf(article) }));
        }
      }
    },
    onSettled: (_, __, article) => {
      void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(article)] });
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
      void queryClient.invalidateQueries({ queryKey: ["backlinks", article] });
    },
  });
}
