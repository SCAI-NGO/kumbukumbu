// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * An address Open in Zotero may go to, as the server's `ZoteroNote` keeps it: `https` on zotero.org or a subdomain of it
 * (no user name, no port), or Zotero's own `zotero://select/`; null for anything else. The note's frontmatter and the
 * state both carry what Zotero's API answered, which is untrusted, so the link is checked again where it is made.
 */
export function zoteroAddress(value: unknown): string | null {
  if (typeof value !== "string" || /[\s\p{Cc}]/u.test(value)) return null;
  if (value.startsWith("zotero://select/")) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const zotero = host === "zotero.org" || host.endsWith(".zotero.org");
  return url.protocol === "https:" && zotero && url.port === "" && url.username === "" && url.password === "" ? url.href : null;
}
