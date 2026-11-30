// SPDX-License-Identifier: AGPL-3.0-or-later
// The router of query runs (ADR 0053, queries UI plan B4): a vault kept on this device is queried in the tab, in a
// disposable Worker, online and offline alike; the server runs a query of a vault not kept here, every query with
// meaning, and, online, any query while the copy's first download isn't through. The vault's files stay in the page,
// beside the unsealed copy: a new Worker gets them once and their changes after, so Stop (terminate) costs a transfer.
import { localTime, queryChanges, queryFiles, queryReady, ranksByMeaning, type QueryFile, type QueryOutcome } from "eidolon-core/read/queries";
import { locate } from "eidolon-core/read/tree";
import type { SealedMirror } from "eidolon-core/store/mirror";
import type { VaultMirror } from "eidolon-core/store/vault";
import type { Cell, QueryRun, RunOutcome, RunRequest, Runner } from "./contract";
import type { FromWorker, Port, ToWorker } from "./worker";

export interface WorkerPort extends Port {
  terminate(): void;
}

/** What the router asks of the app; a test gives its own. */
export interface RouterDeps {
  /** This tab's unlocked copy, or null. */
  mirror(): SealedMirror | null;
  offline(): boolean;
  /** The caller's zone, in which a query's now() and the files' times are read, as the server reads them. */
  zone(): Promise<string>;
  /** Whether the vault's copy follows Kumbu² by polling rather than live, so may be behind. */
  polling(vaultId: string): boolean;
  worker(): WorkerPort;
  /** `POST /api/vaults/{vault}/query`; the request's path is in the vault. */
  server(vault: string, request: RunRequest, signal: AbortSignal): Promise<RunOutcome>;
  now(): number;
}

/** Offline, for a vault this device doesn't keep: nothing is asked. */
export const NOT_KEPT_OFFLINE = "This vault isn't kept on this device: its queries run when you're online.";

const failure = (code: string, message: string): RunOutcome => ({ failure: { code, message, position: null, param: null } });

/** A vault's files beside its copy, and its Worker while one lives. */
class Feed {
  readonly files = new Map<string, QueryFile>();
  types: string | null = null;
  /** The load, then each change in turn: a run waits for what came before it. */
  chain: Promise<void>;
  private worker: WorkerPort | null = null;
  private readonly pending = new Map<number, { message: ToWorker; resolve(outcome: QueryOutcome | null): void }>();
  private readonly unlisten: () => void;

  constructor(readonly vault: VaultMirror, private readonly deps: RouterDeps, changed: (vault: string) => void) {
    this.unlisten = vault.listen((paths) => {
      this.chain = this.chain.then(async () => {
        const change = await queryChanges(vault, paths);
        for (const path of change.removed) this.files.delete(path);
        for (const file of change.files) this.files.set(file.path, file);
        if (change.types !== undefined) this.types = change.types;
        this.worker?.postMessage({ type: "change", change } satisfies ToWorker);
        if (vault.name !== undefined) changed(vault.name);
      }).catch((e: unknown) => console.warn("A change of the offline copy didn't reach its queries.", e));
    });
    this.chain = queryFiles(vault).then(({ files, types }) => {
      for (const file of files) this.files.set(file.path, file);
      this.types = types;
    });
  }

  /** Runs in the Worker; null when stopped. */
  run(id: number, message: ToWorker & { type: "run" }): Promise<QueryOutcome | null> {
    return new Promise((resolve) => {
      this.pending.set(id, { message, resolve });
      void this.chain.then(() => {
        if (this.pending.has(id)) this.port().postMessage(message);
      });
    });
  }

  /** Ends a run: its Worker goes, and the runs it still had start again in a new one. */
  stop(id: number): void {
    const run = this.pending.get(id);
    if (run === undefined) return;
    this.pending.delete(id);
    run.resolve(null);
    this.worker?.terminate();
    this.worker = null;
    for (const other of this.pending.values()) this.port().postMessage(other.message);
  }

  close(): void {
    this.unlisten();
    this.worker?.terminate();
    this.worker = null;
    for (const run of this.pending.values()) run.resolve(null);
    this.pending.clear();
    this.files.clear();
    this.types = null;
  }

  private port(): WorkerPort {
    if (this.worker === null) {
      const worker = this.deps.worker();
      worker.onmessage = (event: MessageEvent<FromWorker>) => {
        const answer = event.data;
        const run = this.pending.get(answer.id);
        if (run === undefined) return;
        this.pending.delete(answer.id);
        run.resolve("outcome" in answer ? answer.outcome : { failure: { code: "failed", message: answer.error, position: null, param: null } });
      };
      worker.postMessage({ type: "start", files: { files: [...this.files.values()], types: this.types } } satisfies ToWorker);
      this.worker = worker;
    }
    return this.worker;
  }
}

/** A run's paths, which are in the vault, as the app names them: under `/<vault>/`. */
function hosted(run: QueryRun, vault: string): QueryRun {
  const at = (path: string) => `/${vault}/${path}`;
  const cell = (c: Cell): Cell => {
    switch (c.t) {
      case "link": return c.resolved ? { ...c, path: at(c.path) } : c;
      case "file": return { ...c, path: at(c.path) };
      case "list": return { ...c, v: c.v.map(cell) };
      case "object": return { ...c, v: c.v.map(([k, v]) => [k, cell(v)] as [string, Cell]) };
      default: return c;
    }
  };
  return {
    ...run,
    rows: run.rows.map((r) => ({ ...r, path: at(r.path), cells: r.cells.map(cell) })),
    groups: run.groups?.map((g) => ({ ...g, value: cell(g.value) })) ?? null,
    warnings: run.warnings.map((w) => ({ ...w, notes: w.notes?.map((n) => ({ ...n, path: at(n.path) })) ?? null })),
  };
}

export interface QueryRouter {
  run: Runner;
  /** Hears the name of each kept vault whose copy took in a change: the blocks showing its queries run them again. */
  onVaultChanged(fn: (vault: string) => void): () => void;
  /**
   * Lets go of every vault whose notes the tab's unlocked copy no longer holds as they were read (locked, wiped,
   * replaced, a vault purged or made discreet): its files beside the copy and its Worker go, as the copy's do.
   */
  prune(): void;
}

export function createRouter(deps: RouterDeps): QueryRouter {
  const feeds = new Map<string, Feed>();
  const listeners = new Set<(vault: string) => void>();
  let ids = 0;

  const prune = () => {
    const mirror = deps.mirror();
    for (const [id, feed] of feeds) {
      if (mirror !== null && !mirror.locked && mirror.vault(id) === feed.vault) continue;
      feed.close();
      feeds.delete(id);
    }
  };

  const feedOf = (vault: VaultMirror) => {
    let feed = feeds.get(vault.id);
    // Locked and opened again, or synced afresh: another mirror of the vault, whose files are read anew.
    if (feed !== undefined && feed.vault !== vault) {
      feed.close();
      feed = undefined;
    }
    if (feed === undefined) {
      feed = new Feed(vault, deps, (name) => listeners.forEach((fn) => fn(name)));
      feeds.set(vault.id, feed);
    }
    return feed;
  };

  const run: Runner = (request) => {
    const [, vaultName = "", ...rest] = request.path.split("/");
    const inVault: RunRequest = { ...request, path: rest.join("/") };
    let stopped = false;
    let stopNow = () => {};
    const stopped$ = new Promise<RunOutcome>((resolve) => (stopNow = () => resolve({ stopped: true })));

    const viaServer = (): Promise<RunOutcome> => {
      const abort = new AbortController();
      const previous = stopNow;
      stopNow = () => {
        abort.abort();
        previous();
      };
      return deps.server(vaultName, inVault, abort.signal)
        .then((outcome) => ("run" in outcome ? { run: hosted(outcome.run, vaultName) } : outcome))
        .catch((e: unknown) => (abort.signal.aborted ? { stopped: true as const } : failure("unavailable", e instanceof Error ? e.message : String(e))));
    };

    const viaWorker = async (feed: Feed): Promise<RunOutcome> => {
      const id = ++ids;
      const previous = stopNow;
      stopNow = () => {
        feed.stop(id);
        previous();
      };
      const zone = await deps.zone();
      if (stopped) return { stopped: true };
      const outcome = await feed.run(id, { type: "run", id, request: inVault, now: localTime(deps.now(), zone), zone });
      if (outcome === null) return { stopped: true };
      if (!("run" in outcome)) return outcome;
      const synced = feed.vault.lastSyncAt;
      const behind = deps.offline() || deps.polling(feed.vault.id);
      // The core's run, read-only, is the shape the app's contract copies (A0).
      return { run: { ...hosted(outcome.run as unknown as QueryRun, vaultName), asOf: behind && synced !== null ? localTime(Date.parse(synced), zone) : null } };
    };

    const route = async (): Promise<RunOutcome> => {
      prune();
      const mirror = deps.mirror();
      const held = mirror === null || mirror.locked ? undefined : locate(mirror, request.path);
      if (held === undefined) return deps.offline() ? failure("offline", NOT_KEPT_OFFLINE) : viaServer();
      const feed = feedOf(held.vault);
      await feed.chain;
      if (stopped) return { stopped: true };
      const file = feed.files.get(inVault.path);
      // Online, the server answers what the copy can't yet answer as it would; offline, the copy is what there is,
      // and the engine says itself that meaning needs a connection.
      if (!deps.offline() && (!queryReady(held.vault) || (file !== undefined && ranksByMeaning(file)))) return viaServer();
      return viaWorker(feed);
    };

    const result = Promise.race([route(), stopped$]);
    return {
      result,
      stop: () => {
        stopped = true;
        stopNow();
      },
    };
  };

  return {
    run,
    onVaultChanged(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    prune,
  };
}
