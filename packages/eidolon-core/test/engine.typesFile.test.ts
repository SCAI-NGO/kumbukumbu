// SPDX-License-Identifier: LGPL-3.0-or-later
// The vault's .obsidian/types.json, the one dot path a host may ask the engine for (ADR 0053): the web app's copy
// needs the declared types for its queries to convert values as the server's do. It comes down only.
import { afterEach, describe, expect, test, vi } from "vitest";
import { TYPES_FILE } from "../src/engine/paths";
import { harness, settle } from "./fakes/harness";

afterEach(() => { vi.useRealTimers(); });

const types = (text: string) => new TextEncoder().encode(text);
const declared = types('{"types": {"due": "date"}}');

describe("the types file, for a host that asks for it", () => {
  test("comes down with the vault, and follows Kumbu²'s changes and removal", async () => {
    const h = await harness({ start: false, typesFile: true, synced: { "a.md": "one" }, remoteFiles: { [TYPES_FILE]: declared } });
    await h.engine.start();
    expect(h.files.binaries.get(TYPES_FILE)).toEqual(declared);

    await h.server.seedFile(TYPES_FILE, types('{"types": {"due": "datetime"}}'));
    await h.engine.check(false);
    expect(new TextDecoder().decode(h.files.binaries.get(TYPES_FILE))).toBe('{"types": {"due": "datetime"}}');

    h.server.agentRemoveFile(TYPES_FILE);
    await h.engine.check(false);
    expect(h.files.binaries.has(TYPES_FILE)).toBe(false);
    expect(h.engine.status().notSynced).toEqual([]);
  });

  test("is never sent: a different copy here gives way to Kumbu²'s, and one Kumbu² hasn't goes", async () => {
    const h = await harness({ start: false, typesFile: true, synced: { "a.md": "one" }, remoteFiles: { [TYPES_FILE]: declared } });
    h.files.binaries.set(TYPES_FILE, types('{"types": {"due": "text"}}'));
    await h.engine.start();
    expect(h.files.binaries.get(TYPES_FILE)).toEqual(declared);
    expect(h.server.files.get(TYPES_FILE)?.bytes).toEqual(declared);

    h.server.agentRemoveFile(TYPES_FILE);
    await h.engine.check(true);
    h.files.binaries.set(TYPES_FILE, types('{"types": {"due": "text"}}'));
    h.engine.localChanged(TYPES_FILE);
    await settle(h, 3000);
    await h.engine.check(true);
    expect(h.server.files.has(TYPES_FILE)).toBe(false);
    expect(h.server.calls.filter((c) => c.method === "putFile" || c.method === "removeFile")).toEqual([]);
  });

  test("stays where it is for a host that doesn't ask, as the Obsidian plugin", async () => {
    const h = await harness({ start: false, synced: { "a.md": "one" }, remoteFiles: { [TYPES_FILE]: declared } });
    h.files.binaries.set(TYPES_FILE, types('{"types": {"due": "text"}}'));
    await h.engine.start();
    await h.engine.check(true);
    expect(new TextDecoder().decode(h.files.binaries.get(TYPES_FILE))).toBe('{"types": {"due": "text"}}');
    expect(h.server.files.get(TYPES_FILE)?.bytes).toEqual(declared);
    expect(h.server.calls.filter((c) => c.method === "readFile" || c.method === "putFile")).toEqual([]);
  });

  test("no other dot path comes with it", async () => {
    const h = await harness({ start: false, typesFile: true, synced: { "a.md": "one" }, remoteFiles: { ".obsidian/app.json": types("{}"), ".obsidian/types.json.bak": declared } });
    await h.engine.start();
    expect([...h.files.binaries.keys()]).toEqual([]);
  });
});
