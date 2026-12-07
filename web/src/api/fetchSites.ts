// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { api, call } from "./client";
import type { components } from "./schema";

export type FetchSitesView = components["schemas"]["FetchSitesView"];
export type FetchSiteView = components["schemas"]["FetchSiteView"];
export type FetchSiteRequest = components["schemas"]["FetchSiteRequest"];

export const fetchSitesKey = ["fetch-sites"];

/** The sites her agents may fetch from (named sources and curl design §3); asked only where the server fetches at all. */
export const useFetchSites = (enabled: boolean) =>
  useQuery({
    queryKey: fetchSitesKey,
    queryFn: () => call(api.GET("/api/account/fetch-sites")),
    enabled,
  });

export const addFetchSite = (body: FetchSiteRequest) => call(api.POST("/api/account/fetch-sites", { body }));

export const editFetchSite = (id: string, body: FetchSiteRequest) =>
  call(
    api.PUT("/api/account/fetch-sites/{id}", {
      params: { path: { id } },
      body,
    }),
  );

export const removeFetchSite = (id: string) => call(api.DELETE("/api/account/fetch-sites/{id}", { params: { path: { id } } }));

export const setFetchAnyHost = (on: boolean) => call(api.PUT("/api/account/fetch-sites/any-host", { body: { on } }));

/**
 * A host as the server takes one (§3.1), for the values of a link (§6.2): a name of ASCII labels, or `*.` and one of at
 * least two labels, optionally `:port`; no address, no path. Lower case and without `:443`, as kept; null for anything else.
 */
export function parseHost(given: string): string | null {
  const match = /^(\*\.)?([^:]+)(?::(\d{1,5}))?$/.exec(given.trim().toLowerCase());
  if (!match) return null;
  const [, wildcard = "", name, port] = match;
  const labels = name.split(".");
  if (name.length > 253 || labels.some((l) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
  // An address in any of its spellings: no top-level name is all digits.
  const top = labels[labels.length - 1];
  if (/^\d+$/.test(top) || top.startsWith("0x")) return null;
  if (wildcard && labels.length < 2) return null;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return null;
  return wildcard + name + (port === undefined || Number(port) === 443 ? "" : `:${Number(port)}`);
}

/** A path prefix as the server takes one (§3.1): from `/`, printable ASCII without spaces, `?` or `#`, no `.` or `..` segment. */
export function parsePrefix(given: string): string | null {
  const prefix = given.trim();
  if (!prefix.startsWith("/") || prefix.length > 1024 || !/^[!-~]+$/.test(prefix) || /[?#]/.test(prefix)) return null;
  return prefix.split("/").some((s) => s === "." || s === "..") ? null : prefix;
}

export type SourceConfirmationView = components["schemas"]["SourceConfirmationView"];

/** A named source as she would confirm it (audit 0.8.0, D5): what it fetches where, with which of her sites and keys. */
export const useSourceConfirmation = (path: string | null) =>
  useQuery({
    queryKey: ["fetch-source", path],
    queryFn: () =>
      call(
        api.GET("/api/account/fetch-sources", {
          params: { query: { path: path! } },
        }),
      ),
    enabled: path !== null,
    retry: false,
  });

/** Confirms the version she saw; the server refuses one that changed since (409). */
export const confirmSource = (path: string, version: string) => call(api.POST("/api/account/fetch-sources/confirm", { body: { path, version } }));

/**
 * A named source as a table's Update from source shows it (update tables from source spec §4, §5): the confirmation's view
 * with `bound`, the URL its parameters (`name=value`) make.
 */
export const useTableSource = (path: string | null, params: string[]) =>
  useQuery({
    queryKey: ["fetch-source", path, params],
    queryFn: () =>
      call(
        api.GET("/api/account/fetch-sources", {
          params: { query: { path: path!, param: params } },
        }),
      ),
    enabled: path !== null,
    retry: false,
  });

export type FetchSourceListed = components["schemas"]["FetchSourceListed"];

/** The vault's named sources, as `curl ls` lists them, for a table's picker. */
export const useVaultSources = (vault: string) =>
  useQuery({
    queryKey: ["fetch-sources", vault],
    queryFn: () => call(api.GET("/api/account/fetch-sources/list", { params: { query: { vault } } })),
    retry: false,
  });

export type FilterListed = components["schemas"]["FilterListedView"];
export type FilterParam = components["schemas"]["FilterParamView"];

/** The filters a source of the vault may name (import filters spec §5.4): the built-ins, then the vault's own. */
export const useVaultFilters = (vault: string, enabled: boolean) =>
  useQuery({
    queryKey: ["filters", vault],
    queryFn: () => call(api.GET("/api/account/filters", { params: { query: { vault } } })),
    enabled,
    retry: false,
  });

/** A source's body, fetched by the server with her sites and keys, the version she saw; and the content type the site declared. */
export async function fetchSourceBody(path: string, version: string, params: string[]): Promise<{ body: ArrayBuffer; contentType: string | null }> {
  const answer = await api.POST("/api/account/fetch-sources/fetch", { body: { path, version, params }, parseAs: "arrayBuffer" });
  const body = await call(Promise.resolve(answer));
  return { body: body as unknown as ArrayBuffer, contentType: answer.response.headers.get("Kumbu-Content-Type") };
}
