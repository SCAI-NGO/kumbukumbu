// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { entryOf, fileKindOfEntry, sourceTypeOf, treeQuery, useVaults } from "../api/notes";
import { titleOf, vaultOf, viewUrl } from "../api/paths";
import { useOffline } from "../offline/mode";
import { useNoteHref } from "../shell/openInPane";
import { useInWindow } from "../windows/context";
import NoteLink from "./NoteLink";
import { addressRoute, vaultAddress, type VaultAddress } from "./vaultLinks";
import { noteAt } from "./wikiLinks";

/** A link's text that is only its address, as a bare one or one in angle brackets has it. */
const isBare = (children: ReactNode) => {
  const [only, more] = Array.isArray(children) ? children : [children];
  return more === undefined && typeof only === "string" && vaultAddress(only) !== null;
};

/**
 * A link by web address (links across vaults design §5): for a reader who can open its vault, a link to the note, under
 * their name for the vault, which stands after it unless it is the vault of `from`, the note shown (none inside an embedded note). For anyone else,
 * `plain`: any web link, and nothing says there is more to it.
 */
export default function VaultAddressLink({ address, from, plain, children }: { address: VaultAddress; from: string | undefined; plain: ReactNode; children: ReactNode }) {
  const vault = useVaults({ passive: true }).data?.find((v) => v.id === address.id);
  const tree = useQuery({ ...treeQuery(vault?.name ?? null), staleTime: 60_000 });
  const noteHref = useNoteHref();
  const inWindow = useInWindow();
  const offline = useOffline();
  // Offline, a vault this device keeps no copy of can't be opened either.
  if (!vault || (offline && !tree.data)) return plain;

  const path = `/${vault.name}/${address.rest}`;
  const entry = entryOf(tree.data, path);
  const text = isBare(children) ? titleOf(path) : children;
  const at = noteAt(`[](<${address.subpath}>)`);
  return (
    <>
      {entry && fileKindOfEntry(entry) === "note" ? (
        <NoteLink to={noteHref(path)} path={path} external={sourceTypeOf(entry)} preview replace={inWindow} state={at} data-note-path={path} data-note-at={JSON.stringify(at ?? null)}>
          {text}
        </NoteLink>
      ) : (
        // A file; or what the tree doesn't have (moved, archived, gone, or the tree isn't read yet): the address's own page finds it.
        <Link to={entry ? viewUrl(path) : addressRoute(address.id, address.rest) + address.subpath} replace={inWindow} className="text-accent-text underline decoration-accent/45 underline-offset-[3px]">
          {text}
        </Link>
      )}
      {(from === undefined || vaultOf(from) !== vault.name) && <span className="ml-1 rounded-[4px] bg-surface-2 px-1 font-mono text-[0.6875em] text-muted">{vault.name}</span>}
    </>
  );
}
