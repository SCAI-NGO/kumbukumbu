// SPDX-License-Identifier: AGPL-3.0-or-later
import { Inbox, Users } from "lucide-react";
import type { VaultMark } from "../api/notes";

/**
 * A kind, on the right of its name (vault kinds design, ADR 0174): a vault shared with her an inbox in blue, her own
 * vault shared with others muted people. Hidden from screen readers: the entry's description says it in words.
 */
export default function VaultKindMark({ mark, size = 16 }: { mark: VaultMark | null; size?: number }) {
  if (mark === "sharedWithMe") return <Inbox data-vault-kind={mark} size={size} strokeWidth={1.8} aria-hidden className="flex-none text-kind-shared" />;
  if (mark === "sharedByMe") return <Users data-vault-kind={mark} size={size} strokeWidth={1.8} aria-hidden className="flex-none text-muted" />;
  return null;
}

/** The colour of a kind's line below the switcher's title; her own vaults, shared or not, have none. */
export const kindLine = (mark: VaultMark | null) => (mark === "sharedWithMe" ? "bg-kind-shared" : null);
