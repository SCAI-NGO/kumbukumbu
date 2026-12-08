// SPDX-License-Identifier: AGPL-3.0-or-later
// What made a kept output, and whether it still matches (kept output and runs spec §2, §3; ADR 0105): the code's hash,
// the sources a run read through `kumbu.*`, as Keep output writes them into the end marker and Read mode reads them back.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { titleOf } from "../api/paths";
import { tablesOf, type Frame } from "./columns";

/**
 * A source a run read: `read`, a note or file at the version the server answered with (null where none came, as from
 * the offline copy); `query`, a named query, named and never compared (its rows depend on notes that may not exist
 * yet); `this`, a table of the block's own note by its ref (an index, `^id`, or `*` for all of them) with its hash, or
 * with `ref` null the note's own text, which holds the output itself and is never compared.
 */
export type Source =
  | { kind: "read"; path: string; version: string | null }
  | { kind: "query"; path: string }
  | { kind: "this"; ref: string; hash: string }
  | { kind: "this"; ref: null; hash: null };

/** The first 16 hex digits of SHA-256 over `text`: enough to tell an edit from none. */
const short = (text: string) => bytesToHex(sha256(utf8ToBytes(text))).slice(0, 16);

/** The hash of a block's code as Read mode sees it: the fence's content, its container's prefix off, no final line end. */
export const codeHash = (code: string) => short(code);

/** The hash of a table as Python got it. */
export const frameHash = (frame: Frame | Frame[]) => short(JSON.stringify(frame));

/** A path or version as one token: percent-encoded but for what a path reads by (`/`) and the safe few. */
const encode = (text: string) => encodeURIComponent(text).replace(/%2F/g, "/").replace(/%3A/g, ":").replace(/%5E/g, "^");

const hash16 = /^[0-9a-f]{16}$/;
const tableRef = /^(?:\*|\d+|\^[A-Za-z0-9-]+)$/;

/** The marker's `read` field: the sources as tokens, apart by one space. */
export function encodeSources(sources: Source[]): string {
  return sources
    .map((s) => {
      if (s.kind === "query") return `query:${encode(s.path)}`;
      if (s.kind === "this") return s.ref === null ? "this" : `this:${s.ref}@${s.hash}`;
      return s.version === null ? encode(s.path) : `${encode(s.path)}@${encode(s.version)}`;
    })
    .join(" ");
}

const decode = (text: string): string | null => {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
};

/** The sources of a marker's `read` field; a token that doesn't read as one is left out. */
export function decodeSources(text: string): Source[] {
  const out: Source[] = [];
  for (const token of text.split(" ")) {
    if (token === "this") {
      out.push({ kind: "this", ref: null, hash: null });
      continue;
    }
    if (token.startsWith("this:")) {
      const [ref, hash] = token.slice(5).split("@");
      if (ref !== undefined && hash !== undefined && tableRef.test(ref) && hash16.test(hash)) out.push({ kind: "this", ref, hash });
      continue;
    }
    if (token.startsWith("query:")) {
      const path = decode(token.slice(6));
      if (path?.startsWith("/")) out.push({ kind: "query", path });
      continue;
    }
    const at = token.indexOf("@");
    const path = decode(at === -1 ? token : token.slice(0, at));
    const version = at === -1 ? null : decode(token.slice(at + 1));
    if (path?.startsWith("/") && (at === -1 || version)) out.push({ kind: "read", path, version });
  }
  return out;
}

/** Why a kept output is out of date: its code, or a source by its name (`more`: how many others differ too). */
export type Stale = { kind: "code" } | { kind: "changed" | "gone" | "table"; name: string; more: number };

/**
 * Whether a kept output still matches: its code first, then its sources in the order they were read. `versions(vault)`
 * is the vault's list by path, undefined where it isn't read (offline, refused): those sources aren't compared, as a
 * line that may be wrong is worse than none. `tables()` hashes the note's own tables now, by ref.
 */
export function staleness(o: {
  code: string | null;
  codeNow: string;
  sources: Source[];
  versions(vault: string): Map<string, string> | undefined;
  tables(): Map<string, string>;
}): Stale | null {
  if (o.code !== null && o.code !== o.codeNow) return { kind: "code" };
  let tables: Map<string, string> | null = null;
  const differing: Exclude<Stale, { kind: "code" }>[] = [];
  for (const s of o.sources) {
    if (s.kind === "this" && s.ref !== null) {
      tables ??= o.tables();
      if (tables.get(s.ref) !== s.hash) differing.push({ kind: "table", name: s.ref, more: 0 });
    } else if (s.kind === "read" && s.version !== null) {
      const list = o.versions(s.path.split("/")[1] ?? "");
      if (!list) continue;
      const now = list.get(s.path);
      if (now !== s.version) differing.push({ kind: now === undefined ? "gone" : "changed", name: titleOf(s.path), more: 0 });
    }
  }
  return differing.length === 0 ? null : { ...differing[0]!, more: differing.length - 1 };
}

/**
 * The note's own tables by the refs its sources name, each hashed as the bridge hashed it: `*` all of them, a number by
 * index, `^id` by its block id. `body` is the note without its frontmatter, as the bridge reads it.
 */
export function ownTables(body: string, refs: string[]): Map<string, string> {
  const tables = tablesOf(body);
  const out = new Map<string, string>();
  for (const ref of refs) {
    const found = ref === "*" ? tables.map((t) => t.frame) : /^\d+$/.test(ref) ? tables[Number(ref)]?.frame : tables.find((t) => t.id === ref.slice(1))?.frame;
    if (found) out.set(ref, frameHash(found));
  }
  return out;
}
