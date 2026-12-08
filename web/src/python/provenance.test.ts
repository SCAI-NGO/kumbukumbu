// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { codeHash, decodeSources, encodeSources, frameHash, ownTables, staleness, type Source } from "./provenance";

describe("codeHash", () => {
  it("is 16 hex digits of SHA-256 over the code", () => {
    // SHA-256("") starts e3b0c442 98fc1c14.
    expect(codeHash("")).toBe("e3b0c44298fc1c14");
    expect(codeHash("x = 1")).toMatch(/^[0-9a-f]{16}$/);
    expect(codeHash("x = 1")).not.toBe(codeHash("x = 2"));
  });
});

describe("frameHash", () => {
  it("tells two frames apart by a cell", () => {
    const a = { columns: [{ name: "n", kind: "number" as const, values: [1, 2] }] };
    const b = { columns: [{ name: "n", kind: "number" as const, values: [1, 3] }] };
    expect(frameHash(a)).toBe(frameHash(structuredClone(a)));
    expect(frameHash(a)).not.toBe(frameHash(b));
  });
});

describe("sources in the marker", () => {
  const sources: Source[] = [
    { kind: "read", path: "/Work/runs.csv", version: "6Q2a" },
    { kind: "read", path: "/Work/Lab notes, 2026@home.md", version: "9X-k_" },
    { kind: "read", path: "/Work/offline.csv", version: null },
    { kind: "query", path: "/Work/Open.base" },
    { kind: "this", ref: "^runs", hash: "0be1aa0be1aa0be1" },
    { kind: "this", ref: "*", hash: "1111222233334444" },
    { kind: "this", ref: null, hash: null },
  ];

  it("writes each source as one token, nothing that splits a field or ends the comment", () => {
    const text = encodeSources(sources);
    expect(text).toBe("/Work/runs.csv@6Q2a /Work/Lab%20notes%2C%202026%40home.md@9X-k_ /Work/offline.csv query:/Work/Open.base this:^runs@0be1aa0be1aa0be1 this:*@1111222233334444 this");
    expect(encodeSources([{ kind: "read", path: "/W/a-->b.md", version: "v" }])).toBe("/W/a--%3Eb.md@v");
  });

  it("reads back what it wrote", () => {
    expect(decodeSources(encodeSources(sources))).toEqual(sources);
  });

  it("drops a token it can't read", () => {
    expect(decodeSources("/Work/a.md@v %E0%A4%A query:nope this:0@zz /Work/b.md")).toEqual([
      { kind: "read", path: "/Work/a.md", version: "v" },
      { kind: "read", path: "/Work/b.md", version: null },
    ]);
  });
});

describe("staleness", () => {
  const versions = new Map([
    ["/Work/runs.csv", "v1"],
    ["/Work/Lab.md", "v7"],
  ]);
  const base = { code: "aaaa", codeNow: "aaaa", sources: [] as Source[], versions: (vault: string) => (vault === "Work" ? versions : undefined), tables: () => new Map<string, string>() };

  it("is current when nothing changed", () => {
    expect(staleness({ ...base, sources: [{ kind: "read", path: "/Work/runs.csv", version: "v1" }] })).toBeNull();
  });

  it("says the code changed first", () => {
    expect(staleness({ ...base, codeNow: "bbbb", sources: [{ kind: "read", path: "/Work/runs.csv", version: "v0" }] })).toEqual({ kind: "code" });
  });

  it("names the changed and the gone sources, the first first", () => {
    expect(staleness({ ...base, sources: [{ kind: "read", path: "/Work/runs.csv", version: "v0" }] })).toEqual({ kind: "changed", name: "runs.csv", more: 0 });
    expect(
      staleness({
        ...base,
        sources: [
          { kind: "read", path: "/Work/Gone.md", version: "v1" },
          { kind: "read", path: "/Work/Lab.md", version: "v6" },
        ],
      }),
    ).toEqual({ kind: "gone", name: "Gone", more: 1 });
  });

  it("leaves out what it can't compare: a vault whose list isn't read, a source without a version, queries, the note's text", () => {
    expect(
      staleness({
        ...base,
        sources: [
          { kind: "read", path: "/Other/a.md", version: "v1" },
          { kind: "read", path: "/Work/x.csv", version: null },
          { kind: "query", path: "/Work/Q.base" },
          { kind: "this", ref: null, hash: null },
        ],
      }),
    ).toBeNull();
  });

  it("compares the note's own tables by their hash", () => {
    const tables = () => new Map([["^runs", "h1"]]);
    expect(staleness({ ...base, tables, sources: [{ kind: "this", ref: "^runs", hash: "h1" }] })).toBeNull();
    expect(staleness({ ...base, tables, sources: [{ kind: "this", ref: "^runs", hash: "h0" }] })).toEqual({ kind: "table", name: "^runs", more: 0 });
    expect(staleness({ ...base, tables, sources: [{ kind: "this", ref: "^gone", hash: "h0" }] })).toEqual({ kind: "table", name: "^gone", more: 0 });
  });

  it("without a code in the marker, compares only the sources", () => {
    expect(staleness({ ...base, code: null, codeNow: "bbbb" })).toBeNull();
  });
});

describe("ownTables", () => {
  it("hashes the note's tables as the bridge does, by the refs named", () => {
    const body = "| a |\n| - |\n| 1 |\n\n| b |\n| - |\n| 2 |\n^second\n";
    const got = ownTables(body, ["0", "^second", "*", "^none", "7"]);
    expect([...got.keys()]).toEqual(["0", "^second", "*"]);
    expect(got.get("0")).not.toBe(got.get("^second"));
  });
});
