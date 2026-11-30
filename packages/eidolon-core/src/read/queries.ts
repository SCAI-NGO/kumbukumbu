// SPDX-License-Identifier: LGPL-3.0-or-later
// A query in the tab (ADR 0053): the files of a vault's copy as a query reads them (Kumbu.Core QueryCommand's vault),
// read once in the page beside the unsealed copy and followed by its changes, and a run over them in the shape the
// server's endpoint answers. The files are plain data, so the host can hand them to a Worker; the key never goes there.
import { TYPES_FILE } from "../engine/paths";
import { Query } from "../query/query";
import { QueryError } from "../query/errors";
import { QueryNote } from "../query/note";
import { Properties } from "../query/properties";
import { PropertyTypes, type PropertyTypeMap } from "../query/propertyTypes";
import { toRun, type QueryRun, type RunFailure, type RunRequest } from "../query/run";
import { DamagedRecordError, type VaultMirror } from "../store/vault";

/** A file of the vault as a query sees it: its text (a note's, a .base file's; empty for any other file), its size in
 * bytes and its times (ms; null where they aren't known). */
export interface QueryFile {
  readonly path: string;
  readonly content: string;
  readonly size: number;
  readonly created: number | null;
  readonly modified: number | null;
}

/** Every file a query of the vault runs over, and the text of its `.obsidian/types.json`, null without one. */
export interface QueryFiles {
  readonly files: readonly QueryFile[];
  readonly types: string | null;
}

/** What changed since: files new or changed, paths gone, and the types file's text when it changed. */
export interface QueryChanges {
  readonly files: readonly QueryFile[];
  readonly removed: readonly string[];
  readonly types?: string | null;
}

export type QueryOutcome = { readonly run: QueryRun } | { readonly failure: RunFailure };

const decoder = new TextDecoder();
const encoder = new TextEncoder();

// Obsidian's vault leaves out every name that starts with a dot and what lies below it, as the server's query does.
const inObsidian = (path: string) => !path.split("/").some((s) => s.startsWith("."));

const hasText = (path: string) => QueryNote.isNotePath(path) || Query.isBaseFile(path);

async function text(vault: VaultMirror, path: string): Promise<string | null> {
  try {
    const bytes = await vault.bytes(path);
    return bytes === null ? null : decoder.decode(bytes);
  } catch (e) {
    // A damaged record is no text; the rest of the vault still runs.
    if (e instanceof DamagedRecordError) return null;
    throw e;
  }
}

/** A path as a query reads it now; null when the copy no longer lists it (deleted here, or gone from Kumbu²). */
async function fileOf(vault: VaultMirror, path: string): Promise<QueryFile | null> {
  const entry = vault.entry(path);
  if (entry === undefined || (entry.local === undefined && (entry.deleted === true || entry.remote === undefined))) return null;
  const times = vault.times(path);
  return {
    path,
    content: entry.local !== undefined && hasText(path) ? ((await text(vault, path)) ?? "") : "",
    size: entry.local?.size ?? entry.remote?.size ?? 0,
    created: times?.created ?? null,
    modified: times?.modified ?? null,
  };
}

const typesOf = (vault: VaultMirror) => (vault.entry(TYPES_FILE)?.local === undefined ? Promise.resolve(null) : text(vault, TYPES_FILE));

/** Every file a query of the vault runs over: notes, the archive's too, and the other files listed, their bytes here or not. */
export async function queryFiles(vault: VaultMirror): Promise<QueryFiles> {
  const files: QueryFile[] = [];
  for (const entry of vault.list()) {
    if (!inObsidian(entry.path)) continue;
    const file = await fileOf(vault, entry.path);
    if (file !== null) files.push(file);
  }
  return { files, types: await typesOf(vault) };
}

/** The changes of these paths, as the mirror's `listen` names them. */
export async function queryChanges(vault: VaultMirror, paths: readonly string[]): Promise<QueryChanges> {
  const files: QueryFile[] = [];
  const removed: string[] = [];
  let types: string | null | undefined;
  for (const path of new Set(paths)) {
    if (path === TYPES_FILE) types = await typesOf(vault);
    else if (inObsidian(path)) {
      const file = await fileOf(vault, path);
      if (file === null) removed.push(path);
      else files.push(file);
    }
  }
  return types === undefined ? { files, removed } : { files, removed, types };
}

/** Whether the copy can answer a query as the server would: every note's text here, and the declared types if any. */
export function queryReady(vault: VaultMirror): boolean {
  const types = vault.entry(TYPES_FILE);
  return vault.notesDone && (types?.remote === undefined || types.local !== undefined);
}

/** Whether the query in a file ranks by meaning, which only the server can (`meaning-offline` here); false for one that
 * can't be read, whose run says why. */
export function ranksByMeaning(file: QueryFile): boolean {
  try {
    return Query.read(new QueryNote(file.path, file.content, QueryNote.isNotePath(file.path) ? Properties.read(file.content) : { values: new Map(), problem: null })).meaning !== null;
  } catch {
    return false;
  }
}

/** A moment (ms) as the wall clock in `zone` shows it, "yyyy-MM-ddTHH:mm:ss", as the engine's now() and file times are. */
export function localTime(ms: number, zone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(ms).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

/**
 * The vault's files for its runs, where they are kept (in the query Worker): the notes as a query reads them, built
 * for a zone and the declared types when a run first needs them, and built again for the paths a change names.
 */
export class QueryIndex {
  private readonly files = new Map<string, QueryFile>();
  private types: string | null;
  private notes = new Map<string, QueryNote>();
  private builtFor: { zone: string; types: PropertyTypeMap } | null = null;

  constructor(start: QueryFiles) {
    for (const file of start.files) this.files.set(file.path, file);
    this.types = start.types;
  }

  apply(change: QueryChanges): void {
    for (const path of change.removed) {
      this.files.delete(path);
      this.notes.delete(path);
    }
    for (const file of change.files) {
      this.files.set(file.path, file);
      this.notes.delete(file.path);
    }
    if (change.types !== undefined && change.types !== this.types) {
      this.types = change.types;
      this.builtFor = null;
    }
  }

  /**
   * Runs a query, a note with a base block or a .base file, by its path in the vault; `now` and the files' times in
   * `zone`. With `source`, the text being edited runs as the query at the path, which must be a file here.
   */
  run(request: RunRequest & { readonly source?: string }, now: string, zone: string): QueryOutcome {
    const types = this.types === null ? PropertyTypes.none : PropertyTypes.read(this.types);
    if (this.builtFor?.zone !== zone || this.builtFor.types !== types) {
      this.notes = new Map();
      this.builtFor = { zone, types };
    }
    const file = this.files.get(request.path);
    if (file === undefined) return { failure: { code: "not-found", message: `There is no note or .base file at ${request.path}.`, position: null, param: null } };
    try {
      const self = request.source === undefined ? this.built(file) : this.note({ ...file, content: request.source, size: encoder.encode(request.source).byteLength }, types, zone);
      const read = Query.read(self);
      const query = request.block === undefined ? read : read.block(request.block);
      const args = new Map(Object.entries(request.args).map(([name, value]) => [name, typeof value === "string" ? [value] : [...value]]));
      const result = query.run(request.view ?? null, args, [...this.files.values()].map((f) => this.built(f)), now, request.rows, request.sort);
      return { run: toRun(result, query.viewNames, (path) => this.files.has(path)) };
    } catch (e) {
      if (!(e instanceof QueryError)) throw e;
      return { failure: { code: e.code, message: e.message, position: e.code === "syntax" ? e.position : null, param: e.param ?? null } };
    }
  }

  private built(file: QueryFile): QueryNote {
    let note = this.notes.get(file.path);
    if (note === undefined) {
      note = this.note(file, this.builtFor!.types, this.builtFor!.zone);
      this.notes.set(file.path, note);
    }
    return note;
  }

  private note(file: QueryFile, types: PropertyTypeMap, zone: string): QueryNote {
    const properties = QueryNote.isNotePath(file.path) ? Properties.read(file.content, types) : { values: new Map(), problem: null };
    const at = (ms: number | null) => (ms === null ? null : localTime(ms, zone));
    return new QueryNote(file.path, file.content, properties, file.size, at(file.created), at(file.modified));
  }
}
