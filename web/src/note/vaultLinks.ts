// SPDX-License-Identifier: AGPL-3.0-or-later
import { inVault } from "../api/paths";

/**
 * A note's or file's web address, `https://host/n/<vault id>/<path>`, which may lead into another vault (links across
 * vaults design §1): `rest` its path in the vault, decoded, `subpath` what follows it (`#Heading`), as written.
 */
export interface VaultAddress {
  id: string;
  rest: string;
  subpath: string;
}

const address = /^https?:\/\/[^\s/]+\/n\/([0-9a-f]{32})\/([^?#]+)(.*)$/;

/** The address read as the server's `VaultLink.Parse` reads it: the id decides, not the host. Null for anything else. */
export function vaultAddress(href: string | undefined): VaultAddress | null {
  const match = address.exec(href ?? "");
  if (!match) return null;
  try {
    const segments = match[2].split("/").map(decodeURIComponent);
    // eslint-disable-next-line no-control-regex
    if (segments.some((s) => s === "" || s === "." || s === ".." || /[/\u0000-\u001f\u007f-\u009f]/.test(s))) return null;
    return { id: match[1], rest: segments.join("/").normalize("NFC"), subpath: match[3] };
  } catch {
    return null;
  }
}

/** A segment as the server's `Uri.EscapeDataString` writes it: a `(` or `)` would end a Markdown link's destination. */
const encodeSegment = (segment: string) => encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The page of an address in this app, `/n/<vault id>/<path>`, which finds what has moved. */
export const addressRoute = (id: string, rest: string) => `/n/${id}/${rest.split("/").map(encodeSegment).join("/")}`;

/** The web address of the note or file at `path`, in the vault of this id, as `cat` prints it to agents. */
export const webAddress = (id: string, path: string) => window.location.origin + addressRoute(id, inVault(path));
