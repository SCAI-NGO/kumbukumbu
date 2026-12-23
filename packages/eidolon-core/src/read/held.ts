// SPDX-License-Identifier: LGPL-3.0-or-later
// What the tree and the words search need of a vault, and no more: so a host that keeps its notes in a store of its own
// can have both without a `SealedMirror`.
import type { Entry } from "../store/vault";

/** A vault whose files are listed and whose bytes can be asked for. `VaultMirror` is one. */
export interface ReadableVault {
  readonly id: string;
  /** Paths name the vault by it; without one the search leaves the vault out. */
  readonly name: string | undefined;
  list(): readonly ReadableEntry[];
  /** Deleted on this device, while the inventory still lists it. */
  removedHere(path: string): boolean;
  /** Null when they aren't here. */
  bytes(path: string): Promise<Uint8Array | null>;
}

/** `local.version` changes with the content: the search reads a note again only when it does. */
export interface ReadableEntry {
  path: string;
  remote?: Entry["remote"];
  local?: Pick<NonNullable<Entry["local"]>, "version" | "size" | "mtime">;
}

/** The vaults to search. `SealedMirror` is one. */
export interface ReadableVaults {
  held(): readonly ReadableVault[];
}
