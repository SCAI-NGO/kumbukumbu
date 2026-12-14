// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SourceId } from "./sources";

const itemId = /^Q[0-9]{1,12}$/;
const itemPath = /^\/wiki\/Q[0-9]{1,12}$/;
const zoteroKey = /^[A-Z0-9]{8}$/;
// .NET's \d is any decimal digit, as \p{Nd} is.
const doi = /^10\.\p{Nd}{4,9}\/\S+$/u;
// A Zotero item as a search names it: its library and key.
const libraryKey = /^(users|groups)\/[1-9][0-9]{0,15}\/(items\/)?[A-Z0-9]{8}$/;

const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

const unescaped = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/**
 * Which source an input is of, as the server's `ExternalInput.Detect` reads it for `external` (external notes design
 * §7): a Wikipedia or Wikidata link or a Q-id is Wikipedia's; a Zotero link (zotero.org or `zotero://select/`), an item
 * as a search names it (`users/1/ABCD2345`) or a DOI (bare or as a doi.org link) is Zotero's; a bare Zotero key (eight
 * capitals or digits, as "NAPOLEON" is too) only where Zotero is `offered`. Words, titles and every other link tell
 * nothing.
 */
export function detect(input: string, offered: readonly SourceId[]): SourceId | null {
  const text = input.trim();
  if (itemId.test(text)) return "wikipedia";
  if (doi.test(text) || libraryKey.test(text) || text.startsWith("zotero://select/")) return "zotero";
  if (/^https?:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    const host = url.hostname.toLowerCase();
    if (within(host, "wikipedia.org") && url.pathname.startsWith("/wiki/")) return "wikipedia";
    if (within(host, "wikidata.org") && itemPath.test(url.pathname)) return "wikipedia";
    if (within(host, "zotero.org")) return "zotero";
    if (within(host, "doi.org") && doi.test(unescaped(url.pathname.replace(/^\/+/, "")))) return "zotero";
    return null;
  }
  return offered.includes("zotero") && zoteroKey.test(text) ? "zotero" : null;
}
