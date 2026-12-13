// SPDX-License-Identifier: LGPL-3.0-or-later
// The files a source keeps beside its note (`.wikipedia/<note>/…`, external note images design): the web app's copy
// takes them so an article shows its pictures offline. Only the source writes them, so they come down only.
import { afterEach, describe, expect, test, vi } from "vitest";
import { eligibility, isSourceFile } from "../src/engine/paths";
import { harness, settle } from "./fakes/harness";

afterEach(() => { vi.useRealTimers(); });

const PICTURE = "Thinkers/.wikipedia/Friedrich Schiller/Schiller 1793.jpg";
const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, n]);

describe("a source's files, for a host that asks for them", () => {
  test("come down with the vault, follow the source's changes and removal, and stay through a full check", async () => {
    const h = await harness({ start: false, sourceFiles: true, synced: { "a.md": "one" }, remoteFiles: { [PICTURE]: jpeg(1) } });
    await h.engine.start();
    expect(h.files.binaries.get(PICTURE)).toEqual(jpeg(1));

    await h.engine.check(true);
    expect(h.files.binaries.get(PICTURE)).toEqual(jpeg(1));
    expect(h.server.files.has(PICTURE)).toBe(true);

    await h.server.seedFile(PICTURE, jpeg(2));
    await h.engine.check(false);
    expect(h.files.binaries.get(PICTURE)).toEqual(jpeg(2));

    h.server.agentRemoveFile(PICTURE);
    await h.engine.check(false);
    expect(h.files.binaries.has(PICTURE)).toBe(false);
    expect(h.engine.status().notSynced).toEqual([]);
  });

  test("are never sent: a change here gives way to the source's, and a removal here brings it back", async () => {
    const h = await harness({ start: false, sourceFiles: true, synced: { "a.md": "one" }, remoteFiles: { [PICTURE]: jpeg(1) } });
    await h.engine.start();

    h.files.binaries.set(PICTURE, jpeg(9));
    h.engine.localChanged(PICTURE);
    await settle(h, 3000);
    expect(h.files.binaries.get(PICTURE)).toEqual(jpeg(1));

    h.files.binaries.delete(PICTURE);
    h.engine.localDeleted(PICTURE);
    await settle(h, 3000);
    await h.engine.check(true);
    expect(h.files.binaries.get(PICTURE)).toEqual(jpeg(1));
    expect(h.server.calls.filter((c) => c.method === "putFile" || c.method === "removeFile")).toEqual([]);
  });

  test("stay where they are for a host that doesn't ask, as the Obsidian plugin", async () => {
    const h = await harness({ start: false, synced: { "a.md": "one" }, remoteFiles: { [PICTURE]: jpeg(1) } });
    await h.engine.start();
    await h.engine.check(true);
    expect(h.files.binaries.has(PICTURE)).toBe(false);
    expect(h.server.calls.filter((c) => c.method === "readFile")).toEqual([]);
  });
});

describe("isSourceFile", () => {
  test("a picture or PDF in a known source's folder, at any depth, the vault's root included", () => {
    expect(isSourceFile(PICTURE)).toBe(true);
    expect(isSourceFile(".wikipedia/Schiller/a.png")).toBe(true);
    expect(isSourceFile("A/.zotero/Paper/paper.pdf")).toBe(true);
    expect(eligibility(PICTURE, true, false, true)).toBe("sync");
  });

  test("nothing else with a dot segment", () => {
    expect(isSourceFile("A/.wikipedia/Schiller/notes.md")).toBe(false);
    expect(isSourceFile("A/.wikipedia/Schiller/data.bin")).toBe(false);
    expect(isSourceFile("A/.wikipedia/a.png")).toBe(true);
    expect(isSourceFile("A/.obsidian/a.png")).toBe(false);
    expect(isSourceFile(".trash/.wikipedia/S/a.png")).toBe(false);
    expect(isSourceFile("A/.wikipedia/.hidden/a.png")).toBe(false);
    expect(isSourceFile("A/.wikipedia")).toBe(false);
    expect(eligibility(PICTURE, true)).toBe("ignored");
    expect(eligibility(PICTURE, false, false, true)).toBe("ignored");
  });
});
