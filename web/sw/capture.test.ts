// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { CAPTURE_CACHE as appCache, dropShare, fileOf, MAX_SHARE_BYTES as appBytes, MAX_SHARES as appShares, sharesIn } from "../src/capture/shares";
import { CAPTURE_CACHE, keepShare, MAX_SHARE_BYTES, MAX_SHARES } from "./capture";

const origin = "https://kumbu.example";

/** Cache Storage's one cache, as far as the share's keeping uses it. */
function fakeCache() {
  const entries = new Map<string, Response>();
  const href = (key: string | Request) => new URL(typeof key === "string" ? key : key.url, origin).href;
  return {
    entries,
    put: async (key: string | Request, response: Response) => void entries.set(href(key), response),
    match: async (key: string | Request) => entries.get(href(key))?.clone(),
    delete: async (key: string | Request) => entries.delete(href(key)),
    keys: async () => [...entries.keys()].map((url) => new Request(url)),
  } as unknown as Cache & { entries: Map<string, Response> };
}

const form = (fields: Record<string, string>, files: File[] = []) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  for (const f of files) data.append("files", f);
  return data;
};

describe("what another app shares, kept until the app saves it", () => {
  it("waits in the cache the app reads", () => {
    expect(appCache).toBe(CAPTURE_CACHE);
    expect([appShares, appBytes]).toEqual([MAX_SHARES, MAX_SHARE_BYTES]);
  });

  it("keeps the text, link and files, and lists them as one share", async () => {
    const cache = fakeCache();
    await keepShare(form({ title: "Pump", text: "Look at this", url: "https://example.com/p" }, [new File(["jpg"], "IMG_1.jpg", { type: "image/jpeg" })]), cache, "a1", new Date("2026-12-08T08:14:00Z"), origin);

    expect(await sharesIn(cache, origin)).toEqual([
      { id: "a1", at: "2026-12-08T08:14:00.000Z", title: "Pump", text: "Look at this", url: "https://example.com/p", files: [{ name: "IMG_1.jpg", type: "image/jpeg", size: 3 }] },
    ]);
    // Its type; its bytes are the browser's Response of the File (jsdom's File is no body to Node's Response).
    expect((await fileOf(cache, "a1", 0, origin))?.type).toBe("image/jpeg");
    expect(await fileOf(cache, "a1", 1, origin)).toBeNull();
  });

  it("lists several shares oldest first, and drops one with its files", async () => {
    const cache = fakeCache();
    await keepShare(form({ text: "second" }), cache, "b", new Date("2026-12-08T09:00:00Z"), origin);
    await keepShare(form({ text: "first" }, [new File(["%PDF"], "a.pdf", { type: "application/pdf" })]), cache, "a", new Date("2026-12-08T08:00:00Z"), origin);
    expect((await sharesIn(cache, origin)).map((s) => s.text)).toEqual(["first", "second"]);

    await dropShare(cache, (await sharesIn(cache, origin))[0], origin);
    expect((await sharesIn(cache, origin)).map((s) => s.id)).toEqual(["b"]);
    expect(cache.entries.size).toBe(1);
  });

  it("leaves out empty fields and empty files, and names a file without a name", async () => {
    const cache = fakeCache();
    await keepShare(form({ title: "", text: "  hi  " }, [new File([], "empty.txt"), new File(["x"], "", { type: "" })]), cache, "c", new Date("2026-12-08T08:00:00Z"), origin);
    expect(await sharesIn(cache, origin)).toEqual([{ id: "c", at: "2026-12-08T08:00:00.000Z", title: "", text: "hi", url: "", files: [{ name: "Shared file", type: "application/octet-stream", size: 1 }] }]);
  });

  it(`keeps at most ${MAX_SHARES} shares: a further one is dropped, and kept again once one goes (ADR 0162)`, async () => {
    const cache = fakeCache();
    for (let i = 0; i < MAX_SHARES; i++) expect(await keepShare(form({ text: `${i}` }), cache, `s${i}`, new Date("2026-12-08T08:00:00Z"), origin)).toBe(true);
    expect(await keepShare(form({ text: "one more" }), cache, "more", new Date("2026-12-08T09:00:00Z"), origin)).toBe(false);
    expect((await sharesIn(cache, origin)).length).toBe(MAX_SHARES);

    await dropShare(cache, (await sharesIn(cache, origin))[0], origin);
    expect(await keepShare(form({ text: "one more" }), cache, "more", new Date("2026-12-08T09:00:00Z"), origin)).toBe(true);
  });

  it("keeps at most 100 MB of files in all: a share that would go past it is dropped whole (ADR 0162)", async () => {
    expect(MAX_SHARE_BYTES).toBe(100 * 1024 * 1024);
    const cache = fakeCache();
    const big = (name: string, mb: number) => new File([new Uint8Array(mb * 1024 * 1024)], name, { type: "application/octet-stream" });
    expect(await keepShare(form({}, [big("a.bin", 60)]), cache, "a", new Date("2026-12-08T08:00:00Z"), origin)).toBe(true);
    expect(await keepShare(form({ text: "with it" }, [big("b.bin", 30), big("c.bin", 20)]), cache, "b", new Date("2026-12-08T09:00:00Z"), origin)).toBe(false);
    expect((await sharesIn(cache, origin)).map((s) => s.id)).toEqual(["a"]);
    expect(cache.entries.size).toBe(2);
    expect(await keepShare(form({}, [big("d.bin", 40)]), cache, "d", new Date("2026-12-08T09:00:00Z"), origin)).toBe(true);
  });
});
