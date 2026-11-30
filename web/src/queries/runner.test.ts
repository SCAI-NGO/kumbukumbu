// SPDX-License-Identifier: AGPL-3.0-or-later
// The router of query runs (ADR 0053): which engine answers, the Worker over a fake transport, Stop on both paths.
import "fake-indexeddb/auto";
import { describe, expect, test, vi } from "vitest";
import type { VaultMirror } from "eidolon-core/store/vault";
import { offlineCopy } from "../offline/testCopy";
import type { RunOutcome, RunRequest } from "./contract";
import { createRouter, NOT_KEPT_OFFLINE, type RouterDeps, type WorkerPort } from "./runner";
import { serveQueries, type Port } from "./worker";

const BIRTHDAYS = `---
type: query
params:
  month:
    type: number
---
\`\`\`base
filters: 'file.inFolder("People") && birthday.month == this.month'
views:
  - type: table
    name: By day
    order: [file.name, birthday]
    sort:
      - property: birthday
        direction: ASC
\`\`\`
`;
const NEAR = "---\ntype: query\nmeaning:\n  property: summary\n  text: \"hens\"\n---\n```base\nviews:\n  - type: table\n    name: All\n```\n";

async function write(vault: VaultMirror, path: string, text: string) {
  await vault.files().writeIf(path, null, text);
}

/** Work kept here with its first download through, People and two queries in it. */
async function kept() {
  const copy = await offlineCopy();
  const work = copy.vaults.Work!;
  await work.setMeta({ name: "Work", notesDone: true });
  await copy.vaults.Team!.setMeta({ name: "Team" });
  await write(work, "People/Ada.md", "---\nbirthday: 2026-12-10\n---\n# Ada\n");
  await write(work, "People/Bob.md", "---\nbirthday: 2026-12-02\n---\n# Bob\n");
  await write(work, "Queries/Birthdays.md", BIRTHDAYS);
  await write(work, "Queries/Near.md", NEAR);
  return { ...copy, work };
}

/** A Worker run in this thread: messages cross as clones, a tick later; a terminated one hears nothing more. */
function inProcess(): WorkerPort & { terminated: boolean } {
  const outer = {
    terminated: false,
    onmessage: null as ((e: MessageEvent) => void) | null,
    postMessage(message: unknown) {
      setTimeout(() => !outer.terminated && inner.onmessage?.({ data: structuredClone(message) } as MessageEvent));
    },
    terminate() {
      outer.terminated = true;
    },
  };
  const inner: Port = {
    onmessage: null,
    postMessage(message: unknown) {
      setTimeout(() => !outer.terminated && outer.onmessage?.({ data: structuredClone(message) } as MessageEvent));
    },
  };
  serveQueries(inner);
  return outer;
}

/** A Worker that never answers, as one deep in a long run. */
function busy(): WorkerPort & { terminated: boolean } {
  const w = { terminated: false, onmessage: null, postMessage() {}, terminate: () => void (w.terminated = true) };
  return w;
}

function router(mirror: RouterDeps["mirror"], o: Partial<RouterDeps> = {}) {
  const workers: (WorkerPort & { terminated: boolean })[] = [];
  const asked: { vault: string; request: RunRequest }[] = [];
  const deps: RouterDeps = {
    mirror,
    offline: () => false,
    zone: () => Promise.resolve("Europe/Vienna"),
    polling: () => false,
    worker: () => {
      const w = inProcess();
      workers.push(w);
      return w;
    },
    server: (vault, request) => {
      asked.push({ vault, request });
      return Promise.resolve({ run: { view: "By day", views: ["By day"], columns: [], total: 1, limit: null, rows: [{ path: "People/Ada.md", isNote: true, cells: [{ t: "file", path: "People/Ada.md" }], group: null, editable: null }], groups: null, summaries: [], warnings: [], meaning: null, asOf: null } });
    },
    now: () => Date.parse("2026-11-29T21:00:00Z"),
    ...o,
  };
  return { ...createRouter(deps), workers, asked };
}

const birthdays: RunRequest = { path: "/Work/Queries/Birthdays.md", args: { month: "12" } };
const paths = (outcome: RunOutcome) => ("run" in outcome ? outcome.run.rows.map((r) => r.path) : outcome);

describe("where a query runs", () => {
  test("a kept vault, its first download through: in the tab, the paths as the app names them", async () => {
    const { mirror } = await kept();
    const r = router(() => mirror);

    const outcome = await r.run(birthdays).result;

    expect(paths(outcome)).toEqual(["/Work/People/Bob.md", "/Work/People/Ada.md"]);
    expect("run" in outcome && outcome.run.rows[0]!.cells).toEqual([{ t: "text", v: "Bob" }, { t: "date", v: "2026-12-02", time: false }]);
    expect(r.asked).toEqual([]);
    expect(r.workers).toHaveLength(1);
  });

  test("a query with meaning, online: the server", async () => {
    const { mirror } = await kept();
    const r = router(() => mirror);

    const outcome = await r.run({ path: "/Work/Queries/Near.md", args: {} }).result;

    expect(r.asked).toEqual([{ vault: "Work", request: { path: "Queries/Near.md", args: {} } }]);
    // The server's paths are in the vault; the app's are under it.
    expect(paths(outcome)).toEqual(["/Work/People/Ada.md"]);
    expect("run" in outcome && outcome.run.rows[0]!.cells).toEqual([{ t: "file", path: "/Work/People/Ada.md" }]);
  });

  test("a query with meaning, offline: the tab, which says it needs a connection", async () => {
    const { mirror } = await kept();
    const r = router(() => mirror, { offline: () => true });

    expect(await r.run({ path: "/Work/Queries/Near.md", args: {} }).result).toEqual({ failure: expect.objectContaining({ code: "meaning-offline" }) });
    expect(r.asked).toEqual([]);
  });

  test("a kept vault before its first download is through: the server online, the copy offline", async () => {
    const { mirror, work } = await kept();
    await work.setMeta({ notesDone: false });

    const online = router(() => mirror);
    await online.run(birthdays).result;
    expect(online.asked).toHaveLength(1);

    const offline = router(() => mirror, { offline: () => true });
    expect(paths(await offline.run(birthdays).result)).toEqual(["/Work/People/Bob.md", "/Work/People/Ada.md"]);
    expect(offline.asked).toEqual([]);
  });

  test("a vault not kept here: the server online; offline nothing is asked", async () => {
    const { mirror } = await kept();
    const online = router(() => mirror);
    await online.run({ path: "/Elsewhere/Q.md", args: {} }).result;
    expect(online.asked.map((a) => a.vault)).toEqual(["Elsewhere"]);

    const offline = router(() => mirror, { offline: () => true });
    expect(await offline.run({ path: "/Elsewhere/Q.md", args: {} }).result).toEqual({ failure: { code: "offline", message: NOT_KEPT_OFFLINE, position: null, param: null } });
    expect(offline.asked).toEqual([]);

    const locked = router(() => null);
    await locked.run(birthdays).result;
    expect(locked.asked).toHaveLength(1);
  });

  test("the text being edited goes with the run, to the tab and the server", async () => {
    const { mirror } = await kept();
    const r = router(() => mirror);
    const source = BIRTHDAYS.replace("direction: ASC", "direction: DESC");

    expect(paths(await r.run({ ...birthdays, source } as RunRequest).result)).toEqual(["/Work/People/Ada.md", "/Work/People/Bob.md"]);

    await r.run({ path: "/Work/Queries/Near.md", args: {}, source: NEAR } as RunRequest).result;
    expect(r.asked[0]!.request).toEqual({ path: "Queries/Near.md", args: {}, source: NEAR });
  });
});

describe("a run in the tab", () => {
  test("is as of the copy's last sync while offline or polling", async () => {
    const { mirror } = await kept();
    const r = router(() => mirror, { offline: () => true });

    const outcome = await r.run(birthdays).result;

    // Never synced in this test: nothing to say it is as of.
    expect("run" in outcome && outcome.run.asOf).toBeNull();
    vi.spyOn(mirror.held().find((v) => v.name === "Work")!, "lastSyncAt", "get").mockReturnValue("2026-11-29T19:05:00.000Z");
    const later = await r.run(birthdays).result;
    expect("run" in later && later.run.asOf).toBe("2026-11-29T20:05:00");
  });

  test("follows the copy's changes, and says which vault changed", async () => {
    const { mirror, work } = await kept();
    const r = router(() => mirror);
    await r.run(birthdays).result;
    const changed: string[] = [];
    r.onVaultChanged((vault) => changed.push(vault));

    await write(work, "People/Cem.md", "---\nbirthday: 2026-12-20\n---\n# Cem\n");
    await vi.waitFor(() => expect(changed).toEqual(["Work"]));

    expect(paths(await r.run(birthdays).result)).toEqual(["/Work/People/Bob.md", "/Work/People/Ada.md", "/Work/People/Cem.md"]);
    // The Worker took the change in; none new was needed.
    expect(r.workers).toHaveLength(1);
  });

  test("stopped mid-run, ends its Worker; the next run starts a new one with the files", async () => {
    const { mirror } = await kept();
    const workers: (WorkerPort & { terminated: boolean })[] = [];
    let next = busy;
    const r = router(() => mirror, {
      worker: () => {
        const w = next();
        workers.push(w);
        return w;
      },
    });

    const handle = r.run(birthdays);
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    handle.stop();

    expect(await handle.result).toEqual({ stopped: true });
    expect(workers[0]!.terminated).toBe(true);
    next = inProcess;
    expect(paths(await r.run(birthdays).result)).toEqual(["/Work/People/Bob.md", "/Work/People/Ada.md"]);
    expect(workers).toHaveLength(2);
  });

  test("another run on the stopped Worker starts again in the new one", async () => {
    const { mirror } = await kept();
    let first = true;
    const r = router(() => mirror, {
      worker: () => {
        const w = first ? busy() : inProcess();
        first = false;
        return w;
      },
    });

    const stopped = r.run(birthdays);
    const other = r.run({ path: "/Work/Queries/Birthdays.md", args: { month: "12" }, rows: 1 });
    await new Promise((resolve) => setTimeout(resolve, 10));
    stopped.stop();

    expect(paths(await other.result)).toEqual(["/Work/People/Bob.md"]);
  });
});

describe("what the tab keeps of a vault's notes", () => {
  test("the copy locked or replaced: every feed and its Worker go, and changes are no longer followed", async () => {
    const { mirror, work } = await kept();
    let held: typeof mirror | null = mirror;
    const r = router(() => held);
    await r.run(birthdays).result;
    const changed: string[] = [];
    r.onVaultChanged((vault) => changed.push(vault));

    held = null;
    r.prune();

    expect(r.workers[0]!.terminated).toBe(true);
    await write(work, "People/Cem.md", "---\nbirthday: 2026-12-20\n---\n# Cem\n");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(changed).toEqual([]);
  });

  test("a vault no longer in the copy: its feed goes, the others stay", async () => {
    const { mirror, vaults } = await kept();
    await vaults.Team!.setMeta({ name: "Team", notesDone: true });
    await write(vaults.Team!, "Queries/Birthdays.md", BIRTHDAYS);
    const r = router(() => mirror);
    await r.run(birthdays).result;
    await r.run({ path: "/Team/Queries/Birthdays.md", args: { month: "12" } }).result;
    expect(r.workers).toHaveLength(2);

    await mirror.purge("v-team");
    r.prune();

    expect(r.workers.map((w) => w.terminated)).toEqual([false, true]);
  });
});

describe("a run on the server", () => {
  test("stopped, aborts its request", async () => {
    const signals: AbortSignal[] = [];
    const r = router(() => null, {
      server: (_vault, _request, signal) => {
        signals.push(signal);
        return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      },
    });

    const handle = r.run(birthdays);
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    handle.stop();

    expect(await handle.result).toEqual({ stopped: true });
    expect(signals[0]!.aborted).toBe(true);
  });
});
