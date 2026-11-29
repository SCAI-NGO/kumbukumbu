// SPDX-License-Identifier: AGPL-3.0-or-later
import { inVault } from "../api/paths";

/** A shell word, quoted where it has to be, as the agents' `sh` reads it. */
const word = (s: string) => (/^[\w./:=@+-]+$/.test(s) ? s : `"${s.replace(/(["\\$`])/g, "\\$1")}"`);

/**
 * "Copy as command" (G8, spec §0 item 1): the agents' command for this call, which runs as it is:
 * `query execute "Queries/Due in a month" --param month=12 --param owner=ravi`.
 */
export function queryCommand(path: string, args: Record<string, string | string[]>, view?: string): string {
  const parts = ["query", "execute", `"${inVault(path).replace(/\.md$/, "").replace(/(["\\$`])/g, "\\$1")}"`];
  if (view) parts.push("--view", word(view));
  for (const [name, value] of Object.entries(args)) for (const v of Array.isArray(value) ? value : [value]) parts.push("--param", word(`${name}=${v}`));
  return parts.join(" ");
}
