// SPDX-License-Identifier: AGPL-3.0-or-later
// The copy against what can happen to the browser's storage: records removed or changed by someone without the key,
// leftovers of an earlier mirror of a vault, a header that doesn't parse. None of it may trash anything in Kumbu².
import { describe, expect, test, vi } from "vitest";
import type { ListedVault } from "../src/engine/ports";
import { MirrorEngines } from "../src/store/engines";
import { IDLE_MS, MirrorCopies, REMEMBERED_IDLE_MS, type SealedMirror } from "../src/store/mirror";
import { Records } from "../src/store/vault";
import { FakeServer } from "./fakes/fakeServer";
import { delivered, FakeBrowser, realClock } from "./fakeStore";

const work = { id: "vault-1f3a", tag: "tag-a", canWrite: true, pending: false };
const signIn = { userId: "user-8d1e", username: "Ada", password: "correct horse battery", label: "Firefox on Linux", idleMs: IDLE_MS };
const png = (size: number, fill = 0) => { const b = new Uint8Array(size).fill(fill); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b; };
const bytes = (text: string) => new TextEncoder().encode(text);

async function setup() {
  const browser = new FakeBrowser();
  browser.slots.vaults = [work];
  const copies = new MirrorCopies(browser.tab());
  const mirror = await copies.create(signIn);
  const server = new FakeServer();
  const vaults: ListedVault[] = [{ id: work.id, name: "Work", canWrite: true }];
  const enginesOf = (m: SealedMirror) => new MirrorEngines({ mirror: m, device: "Firefox on Linux", clock: realClock, listVaults: () => Promise.resolve(vaults), remote: () => server });
  return { browser, copies, mirror, server, enginesOf };
}

const heldPaths = (m: SealedMirror) => m.vault(work.id)?.list().filter((e) => e.local).map((e) => e.path).sort() ?? null;
const removals = (server: FakeServer) => server.calls.filter((c) => c.method === "remove" || c.method === "removeFile").map((c) => String(c.args[0]));
const keysWith = (browser: FakeBrowser, part: string) => [...browser.storage.records.keys()].filter((k) => k.includes(part)).sort();
const reload = async (browser: FakeBrowser, copies: MirrorCopies) =>
  (await new MirrorCopies(browser.tab()).unlockOnline((await copies.forUser(signIn.userId))!)) as SealedMirror;

/** Runs a copy's engines until they have nothing left to do. */
async function runOnce(engines: MirrorEngines) {
  await engines.start();
  await engines.refresh(true);
  await new Promise((r) => setTimeout(r, 100));
  await engines.stop();
}

/** Six notes and a picture, all here, the copy locked: the device left alone. */
async function synced() {
  const s = await setup();
  for (const path of ["a.md", "b.md", "c.md", "d.md", "e.md", "f.md"]) await s.server.seed(path, `text of ${path}`);
  await s.server.seedFile("pic.png", png(3000, 5));
  const engines = s.enginesOf(s.mirror);
  await engines.start();
  await vi.waitFor(() => expect(heldPaths(s.mirror)?.length).toBe(7), { timeout: 5000 });
  await engines.stop();
  s.mirror.lock();
  return s;
}

describe("records removed or changed on the device, without the key", () => {
  test("a removed body, a removed entry, a changed body and a changed entry are damage: nothing is removed in Kumbu²", async () => {
    const { browser, copies, server, enginesOf } = await synced();
    const records = browser.storage.records;
    // The names are opaque, but an entry and the body of one path share theirs.
    const names = keysWith(browser, "/b/").map((k) => k.slice(k.lastIndexOf("/") + 1));
    const prefix = keysWith(browser, "/b/")[0]!.replace(/b\/[^/]+$/, "");
    const flip = (key: string) => { const v = records.get(key)!.slice(); v[v.length - 1]! ^= 1; records.set(key, v); };
    records.delete(`${prefix}b/${names[0]}`);
    records.delete(`${prefix}e/${names[1]}`);
    flip(`${prefix}b/${names[2]}`);
    flip(`${prefix}e/${names[3]}`);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await runOnce(enginesOf(await reload(browser, copies)));
    warn.mockRestore();
    expect(removals(server)).toEqual([]);
    expect(server.notes.size + server.files.size).toBe(7);
  });

  test("every body removed: every note and file stays in Kumbu²", async () => {
    const { browser, copies, server, enginesOf } = await synced();
    for (const key of keysWith(browser, "/b/")) browser.storage.records.delete(key);
    await runOnce(enginesOf(await reload(browser, copies)));
    expect(removals(server)).toEqual([]);
    expect(server.notes.size + server.files.size).toBe(7);
  });

  test("a note deleted on the device is still deleted in Kumbu²", async () => {
    const { browser, copies, server, enginesOf } = await synced();
    const mirror = await reload(browser, copies);
    await mirror.vault(work.id)!.files().trashToLocal("a.md");
    mirror.lock();
    await runOnce(enginesOf(await reload(browser, copies)));
    expect(removals(server)).toEqual(["a.md"]);
  });
});

describe("folder markers on the device", () => {
  const markers = ["Drafts/.vaultkeep", "Projects/.vaultkeep"];

  /** Two notes and two folders kept by their markers, all here, the copy locked. */
  async function withMarkers() {
    const s = await setup();
    await s.server.seed("a.md", "text of a.md");
    await s.server.seed("Projects/b.md", "text of Projects/b.md");
    for (const marker of markers) await s.server.seedFile(marker, new Uint8Array(0));
    const engines = s.enginesOf(s.mirror);
    await engines.start();
    await vi.waitFor(() => expect(heldPaths(s.mirror)).toEqual([...markers, "Projects/b.md", "a.md"]), { timeout: 5000 });
    await engines.stop();
    s.mirror.lock();
    return s;
  }

  test("stat and size report a damaged record as damage", async () => {
    const { browser, copies } = await withMarkers();
    for (const key of keysWith(browser, "/e/")) browser.storage.records.delete(key);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const files = (await reload(browser, copies)).vault(work.id)!.files();
    warn.mockRestore();
    await expect(files.stat("Drafts/.vaultkeep")).rejects.toThrow(/damaged/);
    await expect(files.size("Drafts/.vaultkeep")).rejects.toThrow(/damaged/);
  });

  test("every entry removed on the device: no marker is removed in Kumbu²", async () => {
    const { browser, copies, server, enginesOf } = await withMarkers();
    for (const key of keysWith(browser, "/e/")) browser.storage.records.delete(key);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await runOnce(enginesOf(await reload(browser, copies)));
    warn.mockRestore();
    expect(removals(server)).toEqual([]);
    expect(markers.filter((m) => server.files.has(m))).toEqual(markers);
  });

  test("a real deletion of a folder marker still reaches the server", async () => {
    const { browser, copies, server, enginesOf } = await withMarkers();
    const mirror = await reload(browser, copies);
    const files = mirror.vault(work.id)!.files();
    await files.trashBinaryIf("Drafts/.vaultkeep", mirror.vault(work.id)!.entry("Drafts/.vaultkeep")!.local!.version);
    expect(await files.stat("Drafts/.vaultkeep")).toBeNull();
    expect(await files.size("Drafts/.vaultkeep")).toBeNull();
    mirror.lock();
    await runOnce(enginesOf(await reload(browser, copies)));
    expect(removals(server)).toEqual(["Drafts/.vaultkeep"]);
  });
});

describe("a vault's mirror purged under a write", () => {
  test("a write waiting for the copy's lock is refused once its vault is purged, and leaves nothing behind", async () => {
    const { browser, mirror, server, enginesOf } = await setup();
    await server.seed("a.md", "one");
    const engines = enginesOf(mirror);
    await engines.start();
    await vi.waitFor(() => expect(heldPaths(mirror)).toEqual(["a.md"]));
    await engines.stop();
    const vault = mirror.vault(work.id)!;
    const files = vault.files();

    let release!: () => void;
    const holder = browser.locks.run(`kumbu-mirror:${mirror.header.copy}`, () => new Promise<void>((r) => { release = r; }));
    const purge = mirror.purge(work.id);
    const late = files.writeIf("late.md", null, "typed while the purge waited").then(() => "written", () => "refused");
    await delivered();
    release();
    await holder;
    await purge;
    expect(await late).toBe("refused");
    await expect(vault.stateStore().save({ bases: {}, cursor: null, lastFullAt: null, lastSyncAt: null })).rejects.toThrow();
    await expect(vault.setMeta({ canWrite: false })).rejects.toThrow();
    expect(keysWith(browser, "/v/")).toEqual([]);
    expect(keysWith(browser, "/m/")).toEqual([]);
  });

  test("a vault taken in again starts clean, whatever an earlier mirror of it left in storage", async () => {
    const { browser, copies, mirror, server, enginesOf } = await setup();
    await server.seed("a.md", "one");
    await server.seed("b.md", "two");
    const engines = enginesOf(mirror);
    await engines.start();
    await vi.waitFor(() => expect(heldPaths(mirror)).toEqual(["a.md", "b.md"]));
    await engines.stop();
    // Leftovers as a copy from before this rule could hold them: the vault's records, without its meta.
    const leftovers = [...browser.storage.records].filter(([k]) => k.includes("/v/"));
    await mirror.purge(work.id);
    for (const [k, v] of leftovers) browser.storage.records.set(k, v);
    mirror.lock();

    browser.slots.vaults = [{ ...work, tag: "tag-new" }];
    const again = await reload(browser, copies);
    await runOnce(enginesOf(again));
    expect(removals(server)).toEqual([]);
    expect([...server.notes.keys()].sort()).toEqual(["a.md", "b.md"]);
  });
});

describe("a header that doesn't parse, or isn't in shape", () => {
  test.each([["not JSON", "{"], ["JSON null", "null"], ["empty", ""]])("%s is passed over, and offline can be turned on again with one slot", async (_name, text) => {
    const { browser, copies } = await setup();
    browser.storage.records.set("h/zzzz", bytes(text));
    expect(await copies.forUser(signIn.userId)).not.toBeNull();
    expect(await copies.forUsername("someone else")).toBeNull();
    await copies.create(signIn);
    expect(browser.slots.slots.size).toBe(2);
  });

  /** Ada's header as stored, with `change` made to it, written again. */
  async function changed(change: (header: Record<string, unknown>) => void) {
    const { browser, copies, mirror } = await setup();
    mirror.lock();
    const [name, value] = [...browser.storage.records].find(([k]) => k.startsWith("h/"))!;
    const header = JSON.parse(new TextDecoder().decode(value)) as Record<string, unknown>;
    change(header);
    browser.storage.records.set(name, bytes(JSON.stringify(header)));
    return { browser, copies };
  }

  test.each<[string, (h: Record<string, unknown>) => void]>([
    ["only its schema", (h) => { for (const k of Object.keys(h)) if (k !== "schema") delete h[k]; }],
    ["no slot", (h) => { delete h.slot; }],
    ["a slot without its token", (h) => { h.slot = { id: "s1" }; }],
    ["a token with a line break", (h) => { h.slot = { ...(h.slot as object), token: "abc\r\nX-Other: 1" }; }],
    ["a slot id with a space", (h) => { h.slot = { ...(h.slot as object), id: "s 1" }; }],
    ["no password wrap", (h) => { delete h.password; }],
    ["a wrap without its salt", (h) => { h.password = { ...(h.password as object), salt: 7 }; }],
    ["an idle limit that is no number", (h) => { h.idleMs = "1800000"; }],
    ["a login that is no string", (h) => { h.login = null; }],
  ])("a header with %s is passed over", async (_name, change) => {
    const { copies } = await changed(change);
    expect(await copies.headers()).toEqual([]);
    expect(await copies.forUsername(signIn.username)).toBeNull();
  });

  test("an idle limit above the longest a session has is held to it", async () => {
    const { copies } = await changed((h) => { h.idleMs = 2_000_000_000; });
    expect((await copies.headers())[0]?.idleMs).toBe(REMEMBERED_IDLE_MS);
  });

  test("an idle limit within its range is kept as it is", async () => {
    const { copies } = await changed((h) => { h.idleMs = 60_000; });
    expect((await copies.headers())[0]?.idleMs).toBe(60_000);
  });
});

describe("older records put back in their place", () => {
  /** a.md synced at "the old text", the records of that moment kept aside, then a newer text synced over it. */
  async function replayable() {
    const s = await setup();
    await s.server.seed("a.md", "the old text");
    await s.server.seed("b.md", "to be deleted here");
    let engines = s.enginesOf(s.mirror);
    await engines.start();
    await vi.waitFor(() => expect(heldPaths(s.mirror)).toEqual(["a.md", "b.md"]));
    await engines.stop();
    const at = (part: string) => new Map([...s.browser.storage.records].filter(([k]) => k.includes(part)).map(([k, v]) => [k, v.slice()]));
    const old = { entries: at("/e/"), bodies: at("/b/"), state: at("/v/") };

    await s.server.agentWrite("a.md", "the new text, written elsewhere");
    engines = s.enginesOf(s.mirror);
    await engines.start();
    await vi.waitFor(async () => expect(new TextDecoder().decode((await s.mirror.vault(work.id)!.bytes("a.md"))!)).toBe("the new text, written elsewhere"));
    await engines.stop();
    s.mirror.lock();
    const puts = () => s.server.count("put");
    return { ...s, old, puts, before: puts() };
  }

  const putBack = (browser: FakeBrowser, records: Map<string, Uint8Array<ArrayBuffer>>) => { for (const [k, v] of records) browser.storage.records.set(k, v); };

  test("an older entry and body: the old text is never uploaded over the new", async () => {
    const { browser, copies, server, enginesOf, old, puts, before } = await replayable();
    putBack(browser, old.entries);
    putBack(browser, old.bodies);
    await runOnce(enginesOf(await reload(browser, copies)));
    expect(server.notes.get("a.md")?.content).toBe("the new text, written elsewhere");
    expect(puts()).toBe(before);
  });

  test("an older body under the current entry: not uploaded either", async () => {
    const { browser, copies, server, enginesOf, old, puts, before } = await replayable();
    putBack(browser, old.bodies);
    await runOnce(enginesOf(await reload(browser, copies)));
    expect(server.notes.get("a.md")?.content).toBe("the new text, written elsewhere");
    expect(puts()).toBe(before);
  });

  test("an older deletion made here, put back over a note that is here again: nothing is removed", async () => {
    const { browser, copies, server, enginesOf } = await synced();
    let mirror = await reload(browser, copies);
    await mirror.vault(work.id)!.files().trashToLocal("a.md");
    const deleted = new Map([...browser.storage.records].filter(([k]) => k.includes("/e/")).map(([k, v]) => [k, v.slice()]));
    // Not uploaded: the copy is opened again, the deletion is undone by writing the note back as it was.
    await mirror.vault(work.id)!.files().writeIf("a.md", null, "text of a.md");
    mirror.lock();
    putBack(browser, deleted);
    mirror = await reload(browser, copies);
    await runOnce(enginesOf(mirror));
    expect(removals(server)).toEqual([]);
  });

  test("the whole vault put back as it was: the newer text comes down, nothing old goes up", async () => {
    const { browser, copies, server, enginesOf, old, puts, before } = await replayable();
    putBack(browser, old.state);
    const mirror = await reload(browser, copies);
    await runOnce(enginesOf(mirror));
    expect(server.notes.get("a.md")?.content).toBe("the new text, written elsewhere");
    expect(puts()).toBe(before);
    expect(new TextDecoder().decode((await mirror.vault(work.id)!.bytes("a.md"))!)).toBe("the new text, written elsewhere");
  });

  test("an older state put back under a deletion waiting to upload: the deletion is kept, not taken for a settled one", async () => {
    const { browser, copies } = await synced();
    const mirror = await reload(browser, copies);
    const vault = mirror.vault(work.id)!;
    const older = new Map([...browser.storage.records].filter(([k]) => k.endsWith("/s")).map(([k, v]) => [k, v.slice()]));
    await vault.stateStore().save(await vault.stateStore().load());
    await vault.files().trashToLocal("a.md");
    mirror.lock();
    putBack(browser, older);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const reloaded = (await reload(browser, copies)).vault(work.id)!;
    warn.mockRestore();
    expect(reloaded.entry("a.md")).toMatchObject({ path: "a.md", deleted: true });
    // Kept in storage too: a further open still holds it.
    const warnAgain = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await reload(browser, copies)).vault(work.id)!.entry("a.md")).toMatchObject({ path: "a.md", deleted: true });
    warnAgain.mockRestore();
  });

  test("a change made here and not uploaded yet still goes up after a reload", async () => {
    const { browser, copies, server, enginesOf } = await synced();
    let mirror = await reload(browser, copies);
    const files = mirror.vault(work.id)!.files();
    await files.writeIf("a.md", mirror.vault(work.id)!.entry("a.md")!.local!.version, "edited offline");
    mirror.lock();
    mirror = await reload(browser, copies);
    await runOnce(enginesOf(mirror));
    expect(server.notes.get("a.md")?.content).toBe("edited offline");
  });
});

describe("each adoption of a vault has its own life", () => {
  const NEW = "the new text, written elsewhere";
  const text = async (m: SealedMirror, path: string) => new TextDecoder().decode((await m.vault(work.id)!.bytes(path))!);
  const putBack = (browser: FakeBrowser, records: Map<string, Uint8Array<ArrayBuffer>>) => { for (const [k, v] of records) browser.storage.records.set(k, v); };

  /** a.md and b.md synced, their entries and bodies of that moment kept aside, a newer a.md in Kumbu², the copy locked. */
  async function firstLife() {
    const s = await setup();
    await s.server.seed("a.md", "the old text");
    await s.server.seed("b.md", "another note");
    const engines = s.enginesOf(s.mirror);
    await engines.start();
    await vi.waitFor(() => expect(heldPaths(s.mirror)).toEqual(["a.md", "b.md"]));
    await engines.stop();
    const old = new Map([...s.browser.storage.records].filter(([k]) => k.includes("/e/") || k.includes("/b/")).map(([k, v]) => [k, v.slice()]));
    await s.server.agentWrite("a.md", NEW);
    s.mirror.lock();
    return { ...s, old };
  }

  /** Synced again in the vault's next life, then the first life's records put back and the copy opened once more. */
  async function nextLife(s: Awaited<ReturnType<typeof firstLife>>) {
    let mirror = await reload(s.browser, s.copies);
    const engines = s.enginesOf(mirror);
    await engines.start();
    await vi.waitFor(async () => expect(await text(mirror, "a.md")).toBe(NEW));
    await vi.waitFor(() => expect(heldPaths(mirror)).toEqual(["a.md", "b.md"]));
    await engines.stop();
    mirror.lock();
    const before = s.server.count("put");
    putBack(s.browser, s.old);
    mirror = await reload(s.browser, s.copies);
    await runOnce(s.enginesOf(mirror));
    return { mirror, before };
  }

  test("a record from an earlier adoption of the vault doesn't open in the next", async () => {
    const s = await firstLife();
    s.browser.slots.vaults = [{ ...work, tag: "tag-new" }];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { mirror, before } = await nextLife(s);
    warn.mockRestore();
    expect(s.server.notes.get("a.md")?.content).toBe(NEW);
    expect(s.server.count("put")).toBe(before);
    // Read as damage, never as the older text.
    expect(mirror.vault(work.id)!.damaged("a.md")).toBe(true);
  });

  test("a missing head with records is damage: the vault starts a new life, and the older records never open in it", async () => {
    const s = await firstLife();
    for (const key of keysWith(s.browser, "/v/")) if (key.endsWith("/h")) s.browser.storage.records.delete(key);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { mirror, before } = await nextLife(s);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(removals(s.server)).toEqual([]);
    expect(s.server.notes.get("a.md")?.content).toBe(NEW);
    expect(s.server.count("put")).toBe(before);
    // Read as damage, never as the older text.
    expect(mirror.vault(work.id)!.damaged("a.md")).toBe(true);
  });

  test("the engine's state from an earlier adoption doesn't open in the next", async () => {
    const { browser, copies, mirror } = await setup();
    const empty = { bases: {}, cursor: null, lastFullAt: null, lastSyncAt: null };
    await (await mirror.adopt(work.id)).stateStore().save({ ...empty, bases: { "a.md": "v-older" } });
    const old = new Map([...browser.storage.records].filter(([k]) => k.includes("/v/") && k.endsWith("/s")));
    await mirror.purge(work.id, false);
    await (await mirror.adopt(work.id)).stateStore().save(empty);
    mirror.lock();
    putBack(browser, old);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const again = await reload(browser, copies);
    warn.mockRestore();
    expect((await again.vault(work.id)!.stateStore().load()).bases).toEqual({});
  });

  /** a.md written here as "one", its records of that moment kept aside, and the vault's head removed. */
  async function headRemoved() {
    const s = await setup();
    const vault = await s.mirror.adopt(work.id);
    await vault.files().writeIf("a.md", null, "one");
    const old = new Map([...s.browser.storage.records].filter(([k]) => k.includes("/e/") || k.includes("/b/")).map(([k, v]) => [k, v.slice()]));
    for (const key of keysWith(s.browser, "/v/")) if (key.endsWith("/h")) s.browser.storage.records.delete(key);
    return { ...s, vault, old };
  }

  test("after a missing head, a note written again counts on from a new life", async () => {
    const s = await headRemoved();
    s.mirror.lock();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let mirror = await reload(s.browser, s.copies);
    await mirror.vault(work.id)!.files().writeIf("a.md", null, "two");
    mirror.lock();
    putBack(s.browser, s.old);
    mirror = await reload(s.browser, s.copies);
    warn.mockRestore();
    expect(mirror.vault(work.id)!.entry("a.md")).toBeUndefined();
  });

  test("a head removed while the vault is open: the next write counts on from where this tab was", async () => {
    const s = await headRemoved();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await s.vault.files().writeIf("a.md", null, "two");
    s.mirror.lock();
    putBack(s.browser, s.old);
    const mirror = await reload(s.browser, s.copies);
    warn.mockRestore();
    expect(mirror.vault(work.id)!.entry("a.md")).toBeUndefined();
  });

  test("a vault synced afresh at an opening is taken up afresh by the other tabs that hold it", async () => {
    const s = await headRemoved();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mirror = await reload(s.browser, s.copies);
    warn.mockRestore();
    await vi.waitFor(() => expect(s.mirror.vault(work.id) ?? s.vault).not.toBe(s.vault));
    expect(s.mirror.vault(work.id)!.list()).toEqual([]);
    await expect(s.vault.files().writeIf("b.md", null, "two")).rejects.toThrow();
    expect(mirror.vault(work.id)!.list()).toEqual([]);
  });

  test("notes written in both tabs after a vault was synced afresh at an opening are all kept", async () => {
    const s = await headRemoved();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const other = await reload(s.browser, s.copies);
    await vi.waitFor(() => expect(s.mirror.vault(work.id) ?? s.vault).not.toBe(s.vault));
    const vault = s.mirror.vault(work.id)!;
    await vault.files().writeIf("x.md", null, "written in the first tab");
    await delivered();
    await other.vault(work.id)!.files().writeIf("b.md", null, "written in the second tab");
    // Each tab has heard of the other's note before it locks.
    await vi.waitFor(() => expect([vault.entry("b.md"), other.vault(work.id)!.entry("x.md")]).not.toContain(undefined));
    s.mirror.lock();
    other.lock();
    const again = await reload(s.browser, s.copies);
    warn.mockRestore();
    expect(again.vault(work.id)!.list().map((e) => e.path).sort()).toEqual(["b.md", "x.md"]);
  });

  test("a copy written before lives had epochs opens as it was", async () => {
    const { browser, copies, mirror } = await setup();
    const vault = await mirror.adopt(work.id);
    await vault.files().writeIf("a.md", null, "written offline");
    mirror.lock();
    // Every record as such a copy wrote it: the meta, the head, the entries and the state without an epoch.
    const raw = Uint8Array.from(Buffer.from(browser.slots.slots.get(mirror.header.slot.token)!.key, "base64url"));
    const r = await Records.unlock(browser.tab(), mirror.header.copy, raw);
    for (const [key, sealed] of [...browser.storage.records]) {
      if (!key.startsWith(r.prefix) || key.includes("/b/")) continue;
      const record = (await r.openJson<Record<string, unknown>>(key, sealed))!;
      delete record.e;
      delete record.epoch;
      await browser.storage.write({ put: [await r.sealJson(key, record)] });
    }
    const again = await reload(browser, copies);
    expect(new TextDecoder().decode((await again.vault(work.id)!.bytes("a.md"))!)).toBe("written offline");
    expect(again.vault(work.id)!.waiting()).toBe(1);
  });

  test("a new vault, with no records yet, needs no head", async () => {
    const { browser, copies, mirror } = await setup();
    await mirror.adopt(work.id);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mirror.lock();
    const again = await reload(browser, copies);
    expect(again.vault(work.id)?.list()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
