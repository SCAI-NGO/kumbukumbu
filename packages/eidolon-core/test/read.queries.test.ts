// SPDX-License-Identifier: LGPL-3.0-or-later
// A query in the tab (ADR 0053): the files of a vault's copy as a query reads them, kept beside the copy and followed
// by its changes, and a run over them in the shape the server's endpoint answers.
import { describe, expect, test, vi } from "vitest";
import { SyncEngine } from "../src/engine/engine";
import { TYPES_FILE } from "../src/engine/paths";
import { localTime, QueryIndex, queryChanges, queryFiles, queryReady, ranksByMeaning } from "../src/read/queries";
import { IDLE_MS, MirrorCopies } from "../src/store/mirror";
import type { VaultMirror } from "../src/store/vault";
import { FakeServer } from "./fakes/fakeServer";
import { FakeBrowser, realClock } from "./fakeStore";

const work = { id: "vault-1f3a", tag: "tag-a", canWrite: true, pending: false };
const signIn = { userId: "user-8d1e", username: "Ada", password: "correct horse battery", label: "Firefox on Linux", idleMs: IDLE_MS, iterations: 1000 };
const bytes = (text: string) => new TextEncoder().encode(text);
const png = (size: number) => { const b = new Uint8Array(size); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b; };

const BIRTHDAYS = `---
type: query
params:
  month:
    type: number
    required: true
---
# Birthdays
\`\`\`base
filters:
  and:
    - file.inFolder("People")
    - birthday.month == this.month
views:
  - type: table
    name: By day
    order: [file.basename, birthday, file.mtime]
    sort:
      - property: birthday
        direction: ASC
\`\`\`
`;

function engineFor(vault: VaultMirror, server: FakeServer) {
  const engine: SyncEngine = new SyncEngine({
    vault: "Work", device: "Firefox on Linux", local: vault.files(), remote: vault.inventory(server), state: vault.stateStore(), clock: realClock,
    onStatus: () => {}, onConflict: () => {}, onAuthLost: () => {}, typesFile: true, fetchPolicy: vault.downloadOrder(() => void engine.check(true)),
  });
  return engine;
}

async function people() {
  const server = new FakeServer(() => Date.parse("2026-11-02T08:00:00Z"));
  await server.seed("People/Ada.md", "---\nbirthday: 2026-12-10\n---\n# Ada\n");
  await server.seed("People/Bob.md", "---\nbirthday: 2026-12-02\n---\n# Bob\n");
  await server.seed("People/Cem.md", "---\nbirthday: 2026-07-01\n---\n# Cem\n");
  await server.seed("Queries/Birthdays.md", BIRTHDAYS);
  await server.seed("_archive/Old.md", "---\nbirthday: 2026-12-24\n---\n");
  await server.seedFile("People/face.png", png(2_000_000));
  return server;
}

async function mirrored(server: FakeServer) {
  const browser = new FakeBrowser();
  browser.slots.vaults = [work];
  const mirror = await new MirrorCopies(browser.tab()).create(signIn);
  const vault = await mirror.adopt(work.id);
  const engine = engineFor(vault, server);
  await engine.start();
  await engine.idle();
  return { vault, engine };
}

const run = (index: QueryIndex, path: string, args: Record<string, string | string[]> = {}, rows?: number) =>
  index.run({ path, args, ...(rows === undefined ? {} : { rows }) }, "2026-11-29T12:00:00", "Europe/Vienna");

describe("the files of a vault's copy, as a query reads them", () => {
  test("are every note with its text and every other file listed, its bytes here or not, with Kumbu²'s times", async () => {
    const { vault } = await mirrored(await people());
    const { files, types } = await queryFiles(vault);

    expect(files.map((f) => f.path).sort()).toEqual(["People/Ada.md", "People/Bob.md", "People/Cem.md", "People/face.png", "Queries/Birthdays.md", "_archive/Old.md"]);
    expect(files.find((f) => f.path === "People/Ada.md")).toEqual({
      path: "People/Ada.md", content: "---\nbirthday: 2026-12-10\n---\n# Ada\n", size: 35,
      created: Date.parse("2026-11-02T08:00:00Z"), modified: Date.parse("2026-11-02T08:00:00Z"),
    });
    // Too large to come with the notes: listed with Kumbu²'s size and times, no text.
    expect(vault.entry("People/face.png")?.local).toBeUndefined();
    expect(files.find((f) => f.path === "People/face.png")).toMatchObject({ content: "", size: 2_000_000, created: Date.parse("2026-11-02T08:00:00Z") });
    expect(types).toBeNull();
  });

  test("leave out dot paths, but read the types the vault declares", async () => {
    const server = await people();
    await server.seedFile(TYPES_FILE, bytes('{"types": {"birthday": "text"}}'));
    await server.seedFile(".hidden/notes.md", bytes("x"));
    const { vault } = await mirrored(server);
    await vi.waitFor(() => expect(vault.entry(TYPES_FILE)?.local).toBeDefined());

    const { files, types } = await queryFiles(vault);
    expect(files.some((f) => f.path.startsWith("."))).toBe(false);
    expect(types).toBe('{"types": {"birthday": "text"}}');
  });

  test("are ready for a query once every note's text and the types are here", async () => {
    const server = await people();
    await server.seedFile(TYPES_FILE, bytes('{"types": {}}'));
    const browser = new FakeBrowser();
    browser.slots.vaults = [work];
    const vault = await (await new MirrorCopies(browser.tab()).create(signIn)).adopt(work.id);
    expect(queryReady(vault)).toBe(false);

    const engine = engineFor(vault, server);
    await engine.start();
    await engine.idle();
    await vi.waitFor(() => expect(queryReady(vault)).toBe(true));
  });
});

describe("a run in the tab", () => {
  test("answers as the server's endpoint does: typed cells, the total, local times", async () => {
    const { vault } = await mirrored(await people());
    const index = new QueryIndex(await queryFiles(vault));

    const outcome = run(index, "Queries/Birthdays.md", { month: "12" });

    if (!("run" in outcome)) throw new Error(JSON.stringify(outcome));
    expect(outcome.run.views).toEqual(["By day"]);
    expect(outcome.run.total).toBe(2);
    expect(outcome.run.rows.map((r) => r.path)).toEqual(["People/Bob.md", "People/Ada.md"]);
    expect(outcome.run.rows[0]!.cells).toEqual([
      { t: "text", v: "Bob" }, { t: "date", v: "2026-12-02", time: false }, { t: "date", v: "2026-11-02T09:00:00", time: true },
    ]);
    expect(outcome.run.asOf).toBeNull();
  });

  test("reads the declared types, and a call that can't run is its failure with the parameter", async () => {
    const server = await people();
    await server.seedFile(TYPES_FILE, bytes('{"types": {"birthday": "text"}}'));
    const { vault } = await mirrored(server);
    await vi.waitFor(() => expect(vault.entry(TYPES_FILE)?.local).toBeDefined());
    const index = new QueryIndex(await queryFiles(vault));

    // Declared text: no month to compare.
    const typed = run(index, "Queries/Birthdays.md", { month: "12" });
    expect("run" in typed && typed.run.total).toBe(0);
    expect(run(index, "Queries/Birthdays.md")).toEqual({ failure: expect.objectContaining({ code: "missing-param", param: "month", position: null }) });
    expect(run(index, "Queries/Birthdays.md", { month: "soon" })).toEqual({ failure: expect.objectContaining({ code: "param-value", param: "month" }) });
    expect(run(index, "People/Ada.md")).toEqual({ failure: expect.objectContaining({ code: "no-base", param: null }) });
    expect(run(index, "Queries/Nowhere.md")).toEqual({ failure: expect.objectContaining({ code: "not-found" }) });
  });

  test("takes the text being edited as the query at its path", async () => {
    const { vault } = await mirrored(await people());
    const index = new QueryIndex(await queryFiles(vault));
    const edited = BIRTHDAYS.replace("direction: ASC", "direction: DESC");

    const outcome = index.run({ path: "Queries/Birthdays.md", source: edited, args: { month: "12" } }, "2026-11-29T12:00:00", "UTC");

    expect("run" in outcome && outcome.run.rows.map((r) => r.path)).toEqual(["People/Ada.md", "People/Bob.md"]);
    expect(index.run({ path: "Queries/Unsaved.md", source: edited, args: { month: "12" } }, "2026-11-29T12:00:00", "UTC"))
      .toEqual({ failure: expect.objectContaining({ code: "not-found" }) });
  });

  test("sorts by the column a header asks for", async () => {
    const { vault } = await mirrored(await people());
    const index = new QueryIndex(await queryFiles(vault));

    const outcome = index.run({ path: "Queries/Birthdays.md", args: { month: "12" }, sort: { column: "birthday", direction: "DESC" } }, "2026-11-29T12:00:00", "UTC");

    expect("run" in outcome && outcome.run.rows.map((r) => r.path)).toEqual(["People/Ada.md", "People/Bob.md"]);
  });

  test("runs one base block of a note with two, a block it hasn't being an unknown view", async () => {
    const server = await people();
    await server.seed("Two.md", "```base\nviews:\n  - type: table\n    name: First\n```\n\n```base\nviews:\n  - type: table\n    name: Second\n```\n");
    const { vault } = await mirrored(server);
    const index = new QueryIndex(await queryFiles(vault));

    const second = index.run({ path: "Two.md", args: {}, block: 1 }, "2026-11-29T12:00:00", "UTC");
    expect("run" in second && [second.run.view, second.run.views]).toEqual(["Second", ["Second"]]);
    expect(index.run({ path: "Two.md", args: {}, block: 2 }, "2026-11-29T12:00:00", "UTC")).toEqual({ failure: expect.objectContaining({ code: "unknown-view" }) });
  });

  test("follows the copy's changes", async () => {
    const server = await people();
    const { vault, engine } = await mirrored(server);
    const index = new QueryIndex(await queryFiles(vault));
    const heard: string[][] = [];
    vault.listen((paths) => heard.push([...paths]));

    await server.agentWrite("People/Cem.md", "---\nbirthday: 2026-12-20\n---\n# Cem\n");
    await server.agentWrite("People/Bob.md", null);
    await engine.check(true);
    await engine.idle();
    index.apply(await queryChanges(vault, heard.flat()));

    const outcome = run(index, "Queries/Birthdays.md", { month: "12" });
    expect("run" in outcome && outcome.run.rows.map((r) => r.path)).toEqual(["People/Ada.md", "People/Cem.md"]);
  });

  test("of a query with meaning needs the server", async () => {
    const server = await people();
    await server.seed("Queries/Near.md", "---\ntype: query\nmeaning:\n  property: summary\n  text: \"hens\"\n---\n```base\nviews:\n  - type: table\n    name: All\n```\n");
    const { vault } = await mirrored(server);
    const { files } = await queryFiles(vault);
    const file = (path: string) => files.find((f) => f.path === path)!;

    expect(ranksByMeaning(file("Queries/Near.md"))).toBe(true);
    expect(ranksByMeaning(file("Queries/Birthdays.md"))).toBe(false);
    expect(new QueryIndex({ files, types: null }).run({ path: "Queries/Near.md", args: {} }, "2026-11-29T12:00:00", "UTC"))
      .toEqual({ failure: expect.objectContaining({ code: "meaning-offline" }) });
  });
});

describe("a time in the caller's zone", () => {
  test("is the wall clock there, without a zone", () => {
    expect(localTime(Date.parse("2026-11-29T23:30:05Z"), "Europe/Vienna")).toBe("2026-11-30T00:30:05");
    expect(localTime(Date.parse("2026-07-01T12:00:00Z"), "America/New_York")).toBe("2026-07-01T08:00:00");
  });
});
